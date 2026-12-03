import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_DAYS_PROBED, createLimiter, findOpenDays, therapistsForService } from "./staffAvailability";
import type { TherapistRow } from "./therapists";

// Thursday 3 December 2026, 10:00 in Dublin.
const NOW = new Date("2026-12-03T10:00:00Z");
const SOURCE = { typeId: "111", calendarId: 900 };

function mockAcuity(dates: Record<string, string[]>) {
  const fetchMock = vi.fn(async (url: string) => {
    const p = new URL(url, "https://example.test").searchParams;
    const body =
      p.get("action") === "get-availability"
        ? Object.keys(dates).filter((d) => d.startsWith(p.get("month")!)).map((date) => ({ date }))
        : (dates[p.get("date")!] ?? []).map((t) => ({ time: `${p.get("date")}T${t}:00+0000` }));
    return new Response(JSON.stringify(body));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("therapistsForService", () => {
  const row = (over: Partial<TherapistRow>): TherapistRow => ({ id: 1, name: "Una Walsh", status: "active", calendarid: "900", appointmentidindividual: "111", ...over });
  const types = new Set(["111", "222", "333"]);

  it("lists bookable therapists who offer the service, by name", () => {
    const rows = [
      row({}),
      row({ id: 2, name: "Aoife Example", tags2: "couples", appointmentidcouples: "222" }),
      row({ id: 3, name: "Not Active", status: "inactive" }),
      row({ id: 4, name: "Private Type", appointmentidindividual: "999" }),
      row({ id: 5, name: "Dr Psych", isPsychologist: true, anxietyAssessment: "333" }),
    ];
    expect(therapistsForService(rows, "individual", types).map((t) => t.name)).toEqual(["Aoife Example", "Una Walsh"]);
    expect(therapistsForService(rows, "couples", types).map((t) => t.name)).toEqual(["Aoife Example"]);
    expect(therapistsForService(rows, "psychologist", types)).toEqual([
      { id: "5", name: "Dr Psych", source: { typeId: "333", calendarId: 900, psychologist: true } },
    ]);
  });
});

describe("findOpenDays", () => {
  it("returns the next open days, without times about to start", async () => {
    mockAcuity({ "2026-12-03": ["10:15"], "2026-12-04": ["09:00"], "2026-12-07": ["18:00"], "2027-01-05": ["09:00"] });
    const { days } = await findOpenDays(SOURCE, { count: 2, filter: "any", now: NOW });
    expect(days.map((d) => d.date)).toEqual(["2026-12-04", "2026-12-07"]);
    expect((await findOpenDays(SOURCE, { count: 7, filter: "any", now: NOW })).days).toHaveLength(3);
  });

  it("keeps only times matching the time of day", async () => {
    mockAcuity({ "2026-12-04": ["09:00"], "2026-12-07": ["09:00", "18:00"] });
    expect((await findOpenDays(SOURCE, { count: 3, filter: "evening", now: NOW })).days).toEqual([
      { date: "2026-12-07", times: ["2026-12-07T18:00:00+0000"] },
    ]);
  });

  it("says when it stopped looking", async () => {
    const dates = Object.fromEntries(Array.from({ length: MAX_DAYS_PROBED + 2 }, (_, i) => [`2026-12-${String(i + 5).padStart(2, "0")}`, ["09:00"]]));
    mockAcuity(dates);
    expect(await findOpenDays(SOURCE, { count: 3, filter: "evening", now: NOW })).toEqual({ days: [], truncated: true });
  });

  it("checks one date with a single call", async () => {
    const fetchMock = mockAcuity({ "2026-12-09": ["14:00"] });
    expect((await findOpenDays(SOURCE, { count: 3, filter: "any", date: "2026-12-09", now: NOW })).days).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("createLimiter", () => {
  it("never runs more than the limit, frees places after errors and skips cancelled tasks", async () => {
    const run = createLimiter(2);
    let active = 0;
    let most = 0;
    const task = async () => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
    };
    const cancelled = new AbortController();
    const skipped = vi.fn(task);
    const jobs = [run(task), run(task), run(async () => { throw new Error("x"); }), run(skipped, cancelled.signal), run(task), run(task)];
    cancelled.abort();
    const results = await Promise.allSettled(jobs);
    expect(most).toBe(2);
    expect(skipped).not.toHaveBeenCalled();
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected", "rejected", "fulfilled", "fulfilled"]);
  });
});
