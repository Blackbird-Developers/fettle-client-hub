import { describe, expect, it } from "vitest";
import {
  type DailySeries,
  type Readout,
  BASE_METRICS,
  metricDef,
} from "../../supabase/functions/admin-changes/readout.ts";
import {
  axisValue,
  changesByDate,
  formatChange,
  formatDay,
  formatValue,
  formatWindow,
  trendRows,
  verdictLabel,
} from "./adminChanges";

function series(values: Partial<Record<(typeof BASE_METRICS)[number], number[]>>, since = "2026-12-01"): DailySeries {
  return {
    from: "2026-12-01",
    to: "2026-12-10",
    metrics: Object.fromEntries(
      BASE_METRICS.map((id) => [id, { since, values: values[id] ?? new Array(10).fill(0) }])
    ) as DailySeries["metrics"],
  };
}

const readout = (extra: Partial<Readout>): Readout => ({
  metric: "new_clients",
  before: null,
  after: null,
  daysAfter: 14,
  change: null,
  pointsChange: null,
  verdict: "no_clear_change",
  lastYearChange: null,
  ...extra,
});

describe("formatting", () => {
  it("shows counts and euros per day, and rates as a share", () => {
    expect(formatDay("2026-12-16")).toBe("16 Dec 2026");
    expect(formatValue(metricDef("new_clients"), 4.26)).toBe("4.3 a day");
    expect(formatValue(metricDef("bookings"), 12.6)).toBe("13 a day");
    expect(formatValue(metricDef("revenue"), 1234.5)).toBe("€1,235 a day");
    expect(formatValue(metricDef("website_conversion"), 0.1234)).toBe("12.3%");
    const range = { from: "2026-12-01", to: "2026-12-14" };
    expect(formatWindow(metricDef("new_clients"), { range, days: 14, total: 60, value: 60 / 14 })).toBe("4.3 a day (60 in 14 days)");
    expect(formatWindow(metricDef("website_conversion"), { range, days: 14, total: 6, base: 50, value: 0.12 })).toBe("12.0% (6 of 50)");
    expect(formatWindow(metricDef("ad_spend"), { range, days: 1, total: 120, value: 120 })).toBe("€120 a day (€120 in 1 day)");
    expect(axisValue(metricDef("revenue"), 2500)).toBe("€2.5k");
    expect(axisValue(metricDef("hub_conversion"), 0.25)).toBe("25%");
  });

  it("gives the change as a percentage, or points for rates", () => {
    expect(formatChange(readout({ change: 0.274 }))).toBe("+27%");
    expect(formatChange(readout({ change: -0.05 }))).toBe("-5%");
    expect(formatChange(readout({ change: null }))).toBeNull();
    expect(formatChange(readout({ metric: "website_conversion", pointsChange: -3.44, change: -0.2 }))).toBe("-3.4 points");
  });

  it("labels each result", () => {
    expect(verdictLabel(readout({ verdict: "up" }))).toBe("Went up");
    expect(verdictLabel(readout({ verdict: "too_early", daysAfter: 3 }))).toBe("Too early: 3 of 14 days");
    expect(verdictLabel(readout({ verdict: "no_data" }))).toBe("No figures to compare");
  });
});

describe("trendRows", () => {
  it("gives each day's figure and the 7-day average once 7 days have figures", () => {
    const rows = trendRows(series({ bookings: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }), "bookings", 5);
    expect(rows.map((r) => r.date)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(rows.map((r) => r.value)).toEqual([6, 7, 8, 9, 10]);
    expect(rows[0]!.average).toBeNull();
    expect(rows[1]!.average).toBe(4);
    expect(rows[4]!.average).toBe(7);
  });

  it("works rates out over the 7 days, not as an average of daily shares", () => {
    const rows = trendRows(
      series({ website_opened: [10, 10, 10, 10, 10, 10, 30, 0, 0, 0], website_booked: [5, 5, 5, 5, 5, 5, 0, 0, 0, 0] }),
      "website_conversion",
      4
    );
    expect(rows[0]!.date).toBe("2026-12-07");
    expect(rows[0]!.value).toBe(0);
    expect(rows[0]!.average).toBeCloseTo(30 / 90);
    // Nothing opened that day: no share for the day, but the week still has one.
    expect(rows[1]!.value).toBeNull();
    expect(rows[1]!.average).toBeCloseTo(25 / 80);
  });

  it("has no figures before the metric's first day", () => {
    const rows = trendRows(series({}, "2026-12-09"), "revenue", 3);
    expect(rows.map((r) => r.value)).toEqual([null, 0, 0]);
  });
});

describe("changesByDate", () => {
  it("groups changes by day, inside the dates", () => {
    const c = (id: string, changedOn: string) => ({
      id,
      changedOn,
      area: "hub" as const,
      title: id,
      details: null,
      page: null,
      metric: null,
      link: null,
      source: "manual" as const,
      addedBy: null,
      createdAt: "",
    });
    const map = changesByDate([c("a", "2026-12-02"), c("b", "2026-12-02"), c("c", "2026-11-30")], "2026-12-01", "2026-12-10");
    expect([...map.keys()]).toEqual(["2026-12-02"]);
    expect(map.get("2026-12-02")!.map((x) => x.id)).toEqual(["a", "b"]);
  });
});
