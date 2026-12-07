import { describe, expect, it } from "vitest";
import { type CohortExtras, addMonths, cohortReport, parseCohortParams } from "./cohorts.ts";
import { type SessionRow, buildHistories } from "./logic.ts";

// Monday 7 December 2026, midday.
const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;

let nextId = 1;
function s(customer: string, datetime: string, over: Partial<SessionRow> = {}): SessionRow {
  const at = Date.parse(datetime);
  return {
    id: nextId++,
    customerKey: customer.includes(":") ? customer : `email:${customer}@example.com`,
    at,
    createdAt: at - 7 * DAY,
    kind: "therapy",
    bookedByClient: true,
    calendarId: 1,
    canceled: false,
    category: "individual",
    bookingSource: "website",
    ...over,
  };
}

const noExtras: CohortExtras = { bundleSessionIds: new Set(), freeCalls: new Map(), portalEmails: new Set() };

function report(rows: SessionRow[], extras = noExtras, query = "count=6") {
  const params = parseCohortParams(new URLSearchParams(query));
  if (typeof params === "string") throw new Error(params);
  return cohortReport({ histories: buildHistories(rows), extras, calendars: [{ id: 1, name: "Therapist One" }, { id: 2, name: "Therapist Two" }], params, now: NOW });
}

describe("cohortReport", () => {
  // a: Sept, Oct, Dec (skips Nov). b: Sept only. c: Oct, Nov. d: Dec session still to come.
  const rows = [
    s("a", "2026-09-03T10:00Z"),
    s("a", "2026-09-10T10:00Z"),
    s("a", "2026-10-08T10:00Z"),
    s("a", "2026-12-02T10:00Z"),
    s("b", "2026-09-20T10:00Z", { bookingSource: "team" }),
    s("c", "2026-10-15T10:00Z", { category: "couples", calendarId: 2 }),
    s("c", "2026-11-12T10:00Z", { category: "couples", calendarId: 2 }),
    s("d", "2026-12-20T10:00Z"),
    s("phone:353871234567", "2026-09-05T10:00Z"),
  ];
  const r = report(rows);

  it("groups clients by the month of their first paid session, newest first", () => {
    expect(r.rows.map((row) => [row.start, row.clients])).toEqual([
      ["2026-12-01", 0],
      ["2026-11-01", 0],
      ["2026-10-01", 1],
      ["2026-09-01", 2],
      ["2026-08-01", 0],
      ["2026-07-01", 0],
    ]);
    expect(r.clients).toBe(3);
  });

  it("counts a client in each month they had a session, even after a gap", () => {
    const sept = r.rows.find((row) => row.start === "2026-09-01")!;
    expect(sept.cells.map((c) => [c.month, c.retained, c.eligible, c.partial])).toEqual([
      [0, 2, 2, false],
      [1, 1, 2, false],
      [2, 0, 2, false],
      [3, 1, 2, true],
    ]);
    expect(sept.smallSample).toBe(true);
  });

  it("averages the cohorts over finished months only", () => {
    expect(r.average.map((c) => [c.month, c.retained, c.eligible, c.partial])).toEqual([
      [0, 3, 3, false],
      [1, 2, 3, false],
      // Month 2: a skipped November; December isn't over, so c isn't counted yet.
      [2, 0, 2, false],
    ]);
  });

  it("filters by first service and first therapist", () => {
    expect(report(rows, noExtras, "count=6&service=couples").clients).toBe(1);
    expect(report(rows, noExtras, "count=6&calendar=1").clients).toBe(2);
    expect(r.therapists).toEqual([{ id: 1, name: "Therapist One" }, { id: 2, name: "Therapist Two" }]);
  });

  it("splits clients by behaviour", () => {
    const by = (rep: ReturnType<typeof report>, b: string) => rep.behaviours.find((x) => x.behaviour === b)!;
    // a had session 2 seven days after session 1; b and c didn't.
    expect(by(r, "second_soon")).toMatchObject({ did: { clients: 1 }, didNot: { clients: 2 }, unknown: 0 });
    expect(by(r, "self_booked")).toMatchObject({ did: { clients: 2 }, didNot: { clients: 1 } });
    const extras: CohortExtras = {
      bundleSessionIds: new Set([rows[1].id]),
      freeCalls: new Map([["email:c@example.com", [Date.parse("2026-10-01T10:00Z")]]]),
      portalEmails: new Set(["b@example.com"]),
    };
    const withExtras = report(rows, extras);
    expect(by(withExtras, "bundle")).toMatchObject({ did: { clients: 1 }, didNot: { clients: 2 } });
    expect(by(withExtras, "free_call")).toMatchObject({ did: { clients: 1 }, didNot: { clients: 2 } });
    expect(by(withExtras, "hub_account")).toMatchObject({ did: { clients: 1 }, didNot: { clients: 2 } });
    expect(by(withExtras, "second_soon").did.curve[1]).toMatchObject({ retained: 1, eligible: 1 });
  });

  it("leaves a behaviour unknown until it can be told", () => {
    const recent = report([s("e", "2026-12-01T10:00Z")]);
    expect(recent.behaviours.find((b) => b.behaviour === "second_soon")).toMatchObject({ unknown: 1 });
  });
});

describe("params", () => {
  it("checks the count, service and therapist", () => {
    expect(parseCohortParams(new URLSearchParams(""))).toMatchObject({ count: 12 });
    expect(parseCohortParams(new URLSearchParams("count=5"))).toBe("count must be one of 6, 12, 18, 24");
    expect(parseCohortParams(new URLSearchParams("service=assessment"))).toBe("service must be individual, couples or youth");
    expect(addMonths("2026-11-01", 2)).toBe("2027-01-01");
  });
});
