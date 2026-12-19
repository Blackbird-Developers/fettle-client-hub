import { describe, expect, it } from "vitest";
import {
  type BaseMetricId,
  type DailySeries,
  type SiteChange,
  BASE_METRICS,
  METRICS,
  changeWindows,
  dayDiff,
  isChangesResponse,
  overlapping,
  parseChanges,
  parseNewChange,
  readout,
  shiftDate,
  touchesChristmas,
  valueOn,
} from "./readout.ts";

const FROM = "2025-01-01";
const TO = "2026-12-18";

/** A series where every metric is `fill(date)` from `since`. */
function series(fill: (metric: BaseMetricId, date: string) => number, since: Partial<Record<BaseMetricId, string | null>> = {}): DailySeries {
  const length = dayDiff(FROM, TO) + 1;
  const metrics = Object.fromEntries(
    BASE_METRICS.map((id) => [
      id,
      {
        since: since[id] === undefined ? FROM : since[id],
        values: Array.from({ length }, (_, i) => fill(id, shiftDate(FROM, i))),
      },
    ])
  ) as DailySeries["metrics"];
  return { from: FROM, to: TO, metrics };
}

/** Wobbles between a-1, a and a+1 so the days aren't all the same. */
const wobble = (a: number, date: string) => a + ((Number(date.slice(8)) % 3) - 1);

function change(id: string, changedOn: string, extra: Partial<SiteChange> = {}): SiteChange {
  return {
    id,
    changedOn,
    area: "website",
    title: `Change ${id}`,
    details: null,
    page: null,
    metric: null,
    link: null,
    source: "manual",
    addedBy: null,
    createdAt: "",
    ...extra,
  };
}

describe("METRICS", () => {
  it("has a unique id per metric, and rates built from base metrics", () => {
    const ids = METRICS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of METRICS) {
      if (m.kind === "rate") {
        expect(BASE_METRICS).toContain(m.num);
        expect(BASE_METRICS).toContain(m.den);
      } else expect(BASE_METRICS).toContain(m.id);
    }
  });
});

describe("changeWindows", () => {
  it("takes the 14 days before and after, leaving out the day itself", () => {
    expect(changeWindows("2026-12-16")).toEqual({
      before: { from: "2026-12-02", to: "2026-12-15" },
      after: { from: "2026-12-17", to: "2026-12-30" },
    });
  });
});

describe("touchesChristmas", () => {
  it("is true for dates touching 20 Dec to 6 Jan, in either year", () => {
    expect(touchesChristmas({ from: "2026-12-17", to: "2026-12-30" })).toBe(true);
    expect(touchesChristmas({ from: "2027-01-05", to: "2027-01-18" })).toBe(true);
    expect(touchesChristmas({ from: "2026-12-02", to: "2026-12-15" })).toBe(false);
    expect(touchesChristmas({ from: "2027-01-07", to: "2027-01-20" })).toBe(false);
  });
});

describe("valueOn", () => {
  it("has no value before the metric's first day or outside the series", () => {
    const s = series(() => 3, { website_opened: "2026-12-11" });
    expect(valueOn(s, "website_opened", "2026-12-10")).toBeNull();
    expect(valueOn(s, "website_opened", "2026-12-11")).toBe(3);
    expect(valueOn(s, "bookings", "2026-12-19")).toBeNull();
    expect(valueOn(s, "bookings", "2024-12-31")).toBeNull();
  });

  it("has no value when the metric has no figures at all", () => {
    const s = series(() => 0, { ad_spend: null });
    expect(valueOn(s, "ad_spend", "2026-06-01")).toBeNull();
  });
});

describe("readout", () => {
  it("says up when the 14 days after are clearly higher", () => {
    const s = series((_, d) => wobble(d > "2026-11-01" ? 10 : 4, d));
    const r = readout(s, "new_clients", "2026-11-01");
    expect(r.verdict).toBe("up");
    expect(r.daysAfter).toBe(14);
    expect(r.before?.days).toBe(14);
    expect(r.after?.value).toBeCloseTo(10, 0);
    expect(r.change).toBeGreaterThan(1);
  });

  it("says down when clearly lower", () => {
    const s = series((_, d) => wobble(d > "2026-11-01" ? 3 : 9, d));
    expect(readout(s, "bookings", "2026-11-01").verdict).toBe("down");
  });

  it("says no clear change when the difference is within the day-to-day ups and downs", () => {
    // Days swing 0 to 20; the after average is only slightly higher.
    const s = series((_, d) => (Number(d.slice(8)) % 2 === 0 ? 20 : 0) + (d > "2026-11-01" ? 1 : 0));
    expect(readout(s, "revenue", "2026-11-01").verdict).toBe("no_clear_change");
  });

  it("says no clear change when every day is the same before and after", () => {
    const s = series(() => 5);
    const r = readout(s, "bookings", "2026-11-01");
    expect(r.verdict).toBe("no_clear_change");
    expect(r.change).toBe(0);
  });

  it("is too early while the 14 days after are still running, with the figures so far", () => {
    const s = series((_, d) => wobble(d > "2026-12-10" ? 10 : 4, d));
    const r = readout(s, "new_clients", "2026-12-10");
    expect(r.verdict).toBe("too_early");
    expect(r.daysAfter).toBe(8);
    expect(r.after?.range).toEqual({ from: "2026-12-11", to: "2026-12-18" });
    expect(r.after?.days).toBe(8);
  });

  it("is too early with no figures after when the change was yesterday or today", () => {
    const s = series(() => 4);
    for (const day of ["2026-12-18", "2026-12-19"]) {
      const r = readout(s, "bookings", day);
      expect(r.verdict).toBe("too_early");
      expect(r.daysAfter).toBe(0);
      expect(r.after).toBeNull();
      expect(r.change).toBeNull();
    }
  });

  it("has no data when the figures start after the before weeks begin", () => {
    const s = series(() => 4, { website_opened: "2026-11-11", website_booked: "2026-11-11" });
    expect(readout(s, "website_opened", "2026-11-11").verdict).toBe("no_data");
    expect(readout(s, "website_conversion", "2026-11-11").verdict).toBe("no_data");
    // Fine once 14 days of figures came first.
    expect(readout(s, "website_opened", "2026-11-25").before).not.toBeNull();
  });

  it("judges rates on the totals, needing enough visits in each window", () => {
    // 20 opened a day; 2 booked a day before, 6 after.
    const fill = (m: BaseMetricId, d: string) =>
      m === "website_opened" ? 20 : m === "website_booked" ? (d > "2026-11-01" ? 6 : 2) : 0;
    const r = readout(series(fill), "website_conversion", "2026-11-01");
    expect(r.before).toMatchObject({ total: 28, base: 280, value: 0.1 });
    expect(r.after).toMatchObject({ total: 84, base: 280 });
    expect(r.after!.value).toBeCloseTo(0.3);
    expect(r.pointsChange).toBeCloseTo(20);
    expect(r.change).toBeCloseTo(2);
    expect(r.verdict).toBe("up");

    // Under 20 opened in a window: can't be judged.
    const few = (m: BaseMetricId, d: string) =>
      m === "website_opened" ? (Number(d.slice(8)) % 14 === 0 ? 1 : 0) : m === "website_booked" ? (d > "2026-11-01" && Number(d.slice(8)) % 14 === 0 ? 1 : 0) : 0;
    expect(readout(series(few), "website_conversion", "2026-11-01").verdict).toBe("no_clear_change");
  });

  it("gives a rate of 0 when nothing was opened", () => {
    const r = readout(series(() => 0), "hub_conversion", "2026-11-01");
    expect(r.before?.value).toBe(0);
    expect(r.change).toBeNull();
  });

  it("sets the same weeks a year earlier beside it", () => {
    const s = series((_, d) => (d > "2025-11-02" && d < "2026-01-01" ? 8 : 4));
    const r = readout(s, "bookings", "2026-11-01");
    expect(shiftDate("2026-11-01", -364)).toBe("2025-11-02");
    expect(r.lastYearChange).toBeCloseTo(1);
    // No figures a year before: none.
    expect(readout(s, "bookings", "2025-06-01").lastYearChange).toBeNull();
  });
});

describe("overlapping", () => {
  it("lists the other changes inside the before and after weeks", () => {
    const a = change("a", "2026-12-15");
    const b = change("b", "2026-12-01");
    const c = change("c", "2026-12-29");
    const d = change("d", "2026-11-30");
    const e = change("e", "2026-12-30");
    // Both 14 days away: the later one first.
    expect(overlapping([a, b, c, d, e], a).map((x) => x.id)).toEqual(["c", "b"]);
  });

  it("puts the nearest changes first", () => {
    const a = change("a", "2026-12-15");
    const far = change("far", "2026-12-02");
    const near = change("near", "2026-12-14");
    const same = change("same", "2026-12-15");
    const after = change("after", "2026-12-20");
    expect(overlapping([far, after, near, a, same], a).map((x) => x.id)).toEqual(["same", "near", "after", "far"]);
  });
});

describe("parseChanges", () => {
  it("reads database rows and skips malformed ones", () => {
    const rows = parseChanges([
      {
        id: "1",
        changed_on: "2026-12-16",
        area: "website",
        title: " Pricing page redesign ",
        details: "",
        page: "/pricing/",
        metric: "new_clients",
        link: "https://fettle.ie/pricing/",
        source: "history",
        created_by_email: null,
        created_at: "2026-12-19T10:00:00Z",
      },
      { id: "2", changed_on: "2026-12-16", area: "nowhere", title: "Bad area" },
      { id: "3", changed_on: "16 Dec", area: "hub", title: "Bad date" },
      { id: "4", changed_on: "2026-12-16", area: "hub", title: "Unknown metric", metric: "vibes", source: "elsewhere" },
      null,
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ title: "Pricing page redesign", details: null, metric: "new_clients", source: "history" });
    expect(rows[1]).toMatchObject({ metric: null, source: "manual" });
  });

  it("reads its own output back", () => {
    const one = change("x", "2026-12-01", { metric: "free_calls", addedBy: "staff@fettle.ie" });
    expect(parseChanges([one])).toEqual([one]);
  });
});

describe("isChangesResponse", () => {
  it("checks the shape", () => {
    expect(isChangesResponse({ changes: [], series: { from: FROM, to: TO, metrics: {} } })).toBe(true);
    expect(isChangesResponse({ changes: [] })).toBe(false);
    expect(isChangesResponse(null)).toBe(false);
  });
});

describe("parseNewChange", () => {
  const today = "2026-12-19";
  const good = { changedOn: "2026-12-19", area: "website", title: "New hero image", metric: "new_clients" };

  it("accepts a complete change and trims it", () => {
    expect(parseNewChange({ ...good, title: "  New hero image ", details: " ", link: "https://fettle.ie/" }, today)).toEqual({
      changedOn: "2026-12-19",
      area: "website",
      title: "New hero image",
      details: null,
      page: null,
      metric: "new_clients",
      link: "https://fettle.ie/",
    });
    expect(parseNewChange({ ...good, metric: "" }, today)).toMatchObject({ metric: null });
  });

  it("explains what's wrong", () => {
    expect(parseNewChange(null, today)).toMatch(/Fill in/);
    expect(parseNewChange({ ...good, changedOn: "19/12/2026" }, today)).toMatch(/date/);
    expect(parseNewChange({ ...good, changedOn: "2026-12-20" }, today)).toMatch(/future/);
    expect(parseNewChange({ ...good, changedOn: "2019-12-31" }, today)).toMatch(/too long ago/);
    expect(parseNewChange({ ...good, area: "space" }, today)).toMatch(/where/);
    expect(parseNewChange({ ...good, title: "ab" }, today)).toMatch(/what changed/);
    expect(parseNewChange({ ...good, title: "x".repeat(201) }, today)).toMatch(/under 200/);
    expect(parseNewChange({ ...good, details: "x".repeat(2001) }, today)).toMatch(/details/);
    expect(parseNewChange({ ...good, page: "x".repeat(201) }, today)).toMatch(/page/);
    expect(parseNewChange({ ...good, metric: "vibes" }, today)).toMatch(/figure/);
    expect(parseNewChange({ ...good, link: "http://fettle.ie" }, today)).toMatch(/https/);
    expect(parseNewChange({ ...good, link: "javascript:alert(1)" }, today)).toMatch(/https/);
  });
});
