import { describe, expect, it } from "vitest";
import {
  type FollowupState,
  checkAfter,
  churnReport,
  entriesIn,
  parseChurnParams,
  parseFollowups,
  therapyHistories,
} from "./churn.ts";
import { type SessionRow, buildHistories } from "./logic.ts";

// Monday 7 December 2026, midday.
const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
const OCT = { from: "2026-10-01", to: "2026-10-31" };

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
    bookingSource: null,
    ...over,
  };
}

const history = (rows: SessionRow[]) => therapyHistories(buildHistories(rows));
const followup = (over: Partial<FollowupState>): FollowupState => ({
  outcome: null,
  outcomeAt: null,
  reasons: [],
  followUpDue: null,
  ...over,
});

function only(rows: SessionRow[], followups = new Map<string, FollowupState>(), range = OCT) {
  const { entries } = entriesIn(history(rows), range, followups, NOW);
  expect(entries).toHaveLength(1);
  return entries[0];
}

describe("checkAfter", () => {
  it("keeps a client whose next session is within 30 days", () => {
    const e = only([s("a", "2026-10-05T10:00Z"), s("a", "2026-10-28T10:00Z"), s("a", "2026-11-20T10:00Z")]);
    expect(e.session.date).toBe("2026-10-28");
    expect(e.sessionNumber).toBe(2);
    expect(e.check).toMatchObject({ status: "kept", switched: false });
  });

  it("keeps a client who booked within 30 days a session that's later than that", () => {
    const later = s("a", "2026-11-25T10:00Z", { createdAt: Date.parse("2026-10-20T10:00Z") });
    expect(only([s("a", "2026-10-10T10:00Z"), later]).check.status).toBe("kept");
  });

  it("churns a client with nothing booked or held within 30 days, and notes a later return", () => {
    const back = s("a", "2026-11-20T10:00Z", { createdAt: Date.parse("2026-11-15T10:00Z") });
    const e = only([s("a", "2026-10-10T10:00Z"), back]);
    expect(e.check).toMatchObject({ status: "churned", churnedOn: "2026-11-09", reasons: ["no_reason"], cameBackAt: back.at });
  });

  it("calls a move to another therapist a switch, not churn", () => {
    const e = only([s("a", "2026-10-10T10:00Z"), s("a", "2026-10-24T10:00Z", { calendarId: 2, createdAt: Date.parse("2026-10-12T10:00Z") })], undefined, { from: "2026-10-01", to: "2026-10-15" });
    expect(e.check).toMatchObject({ status: "kept", switched: true });
  });

  it("doesn't count a client who rebooked until their 30 days are up, so recent months aren't all stayers", () => {
    const rows = [s("a", "2026-11-25T10:00Z"), s("a", "2026-12-02T10:00Z")];
    const { entries } = entriesIn(history(rows), { from: "2026-11-01", to: "2026-11-30" }, new Map(), NOW);
    expect(entries[0].check).toMatchObject({ status: "kept", windowClosed: false });
    const params = parseChurnParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&compare=off"));
    if (typeof params === "string") throw new Error(params);
    expect(churnReport({ histories: buildHistories(rows), followups: new Map(), calendars: [], params, now: NOW }).totals).toMatchObject({
      active: 1,
      kept: 0,
      open: 1,
      rate: null,
    });
  });

  it("leaves the window open until 30 days have passed", () => {
    expect(only([s("a", "2026-11-20T10:00Z")], undefined, { from: "2026-11-01", to: "2026-11-30" }).check.status).toBe("open");
  });

  it("ignores cancelled sessions, assessments and sessions still to come", () => {
    const rows = [
      s("a", "2026-10-10T10:00Z"),
      s("a", "2026-10-20T10:00Z", { canceled: true }),
      s("a", "2026-10-25T10:00Z", { category: "assessment", kind: "assessment" }),
    ];
    expect(only(rows).check.status).toBe("churned");
    expect(entriesIn(history([s("b", "2026-12-20T10:00Z")]), { from: "2026-12-01", to: "2026-12-31" }, new Map(), NOW).entries).toEqual([]);
  });

  it("uses the outcome staff recorded after the session", () => {
    const rows = [s("a", "2026-10-10T10:00Z")];
    const at = Date.parse("2026-10-20T10:00Z");
    const with_ = (f: Partial<FollowupState>) => only(rows, new Map([["email:a@example.com", followup(f)]])).check;
    expect(with_({ outcome: "not_continuing", outcomeAt: at, reasons: ["price", "timing"] }).reasons).toEqual(["price", "timing"]);
    expect(with_({ outcome: "not_continuing", outcomeAt: at }).reasons).toEqual(["other"]);
    expect(with_({ outcome: "no_answer", outcomeAt: at }).reasons).toEqual(["no_answer"]);
    // Recorded before the session: about an earlier departure.
    expect(with_({ outcome: "not_continuing", outcomeAt: Date.parse("2026-09-01T10:00Z"), reasons: ["price"] }).reasons).toEqual(["no_reason"]);
  });

  it("doesn't count Continue later as churn until its date has passed", () => {
    const rows = [s("a", "2026-10-10T10:00Z")];
    const at = Date.parse("2026-10-20T10:00Z");
    const key = "email:a@example.com";
    expect(only(rows, new Map([[key, followup({ outcome: "follow_up_later", outcomeAt: at, followUpDue: "2026-12-07" })]])).check.status).toBe("paused");
    expect(only(rows, new Map([[key, followup({ outcome: "follow_up_later", outcomeAt: at, followUpDue: "2026-12-06" })]])).check).toMatchObject({
      status: "churned",
      reasons: ["continue_later"],
    });
  });

  it("checks a session in place, given what came after", () => {
    const [h] = history([s("a", "2026-10-10T10:00Z")]);
    expect(checkAfter(h.sessions[0], [], undefined, NOW).status).toBe("churned");
  });
});

describe("churnReport", () => {
  const rows = [
    // Left after session 1, individual, therapist 1.
    s("a", "2026-10-05T10:00Z"),
    // Kept, couples, therapist 2.
    s("b", "2026-10-06T10:00Z", { category: "couples", calendarId: 2 }),
    s("b", "2026-10-20T10:00Z", { category: "couples", calendarId: 2 }),
    s("b", "2026-11-03T10:00Z", { category: "couples", calendarId: 2 }),
    // Left after session 3, youth, therapist 2.
    s("c", "2026-09-01T10:00Z", { category: "youth", calendarId: 2 }),
    s("c", "2026-09-20T10:00Z", { category: "youth", calendarId: 2 }),
    s("c", "2026-10-08T10:00Z", { category: "youth", calendarId: 2 }),
    // Switched from therapist 1 to 2: kept.
    s("d", "2026-10-09T10:00Z"),
    s("d", "2026-10-30T10:00Z", { calendarId: 2 }),
    s("d", "2026-11-25T10:00Z", { calendarId: 2 }),
    // No email: left out.
    s("phone:353871234567", "2026-10-07T10:00Z"),
  ];
  const params = parseChurnParams(new URLSearchParams("from=2026-10-01&to=2026-10-31"));
  if (typeof params === "string") throw new Error(params);
  const report = churnReport({
    histories: buildHistories(rows),
    followups: new Map([["email:a@example.com", followup({ outcome: "not_continuing", outcomeAt: Date.parse("2026-10-20T10:00Z"), reasons: ["price"] })]]),
    calendars: [{ id: 1, name: "Therapist One" }, { id: 2, name: "Therapist Two" }],
    params,
    now: NOW,
  });

  it("counts business churn by each client's last session in the range", () => {
    expect(report.totals).toMatchObject({ active: 4, churned: 2, kept: 2, switched: 0, open: 0, rate: 0.5, unverified: 1 });
    expect(report.totals.byStage.first).toMatchObject({ active: 1, churned: 1, rate: 1 });
    expect(report.totals.byStage.later).toMatchObject({ active: 3, churned: 1 });
    expect(report.totals.byReason).toEqual([
      { reason: "no_reason", clients: 1 },
      { reason: "price", clients: 1 },
    ]);
    expect(report.totals.finalOn).toBe("2026-12-01");
  });

  it("splits by service", () => {
    const by = Object.fromEntries(report.totals.byService.map((x) => [x.service, x.counts]));
    expect(by.individual).toMatchObject({ active: 2, churned: 1, kept: 1 });
    expect(by.couples).toMatchObject({ active: 1, churned: 0 });
    expect(by.youth).toMatchObject({ active: 1, churned: 1 });
  });

  it("puts each client against the therapist of their last session in the range", () => {
    expect(report.byTherapist.map((t) => [t.therapist, t.counts.active, t.counts.churned, t.smallSample])).toEqual([
      ["Therapist Two", 3, 1, true],
      ["Therapist One", 1, 1, true],
    ]);
  });

  it("gives a monthly series with maturing months marked", () => {
    expect(report.series.map((p) => [p.key, p.counts.rate, p.final])).toEqual([["2026-10-01", 0.5, true]]);
    const nov = parseChurnParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&compare=off"));
    if (typeof nov === "string") throw new Error(nov);
    const r = churnReport({ histories: buildHistories(rows), followups: new Map(), calendars: [], params: nov, now: NOW });
    expect(r.compare).toBeNull();
    expect(r.series[0]).toMatchObject({ final: false, finalOn: "2026-12-31" });
    // b's window closed on 3 December with nothing booked; d's is still open.
    expect(r.totals).toMatchObject({ active: 2, churned: 1, open: 1, kept: 0, rate: 1 });
  });
});

describe("parseFollowups and parseChurnParams", () => {
  it("reads followup rows, dropping unknown reasons", () => {
    const m = parseFollowups([
      { customer_key: "email:a@example.com", outcome: "not_continuing", outcome_at: "2026-10-20T10:00:00Z", not_continuing_reasons: ["price", "bogus"], follow_up_due: null },
      { outcome: "booked" },
    ]);
    expect([...m.keys()]).toEqual(["email:a@example.com"]);
    expect(m.get("email:a@example.com")).toEqual({ outcome: "not_continuing", outcomeAt: Date.parse("2026-10-20T10:00:00Z"), reasons: ["price"], followUpDue: null });
  });

  it("checks the dates", () => {
    expect(parseChurnParams(new URLSearchParams("from=2026-10-31&to=2026-10-01"))).toBe("from and to must be dates, from first");
    expect(parseChurnParams(new URLSearchParams("from=2026-10-01&to=2026-10-31&compare=year"))).toMatchObject({
      compare: true,
      compareRange: { from: "2025-10-01", to: "2025-10-31" },
    });
  });
});
