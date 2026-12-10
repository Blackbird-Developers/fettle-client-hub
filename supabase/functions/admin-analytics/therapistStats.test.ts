import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "./logic";
import { parseTherapistStatsParams, therapistStatsReport } from "./therapistStats";

const at = (iso: string) => Date.parse(iso);
const DAY = 24 * 3600 * 1000;
const session = (id: number, key: string, when: string, calendarId: number, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  customerKey: key,
  at: at(when),
  createdAt: at(when) - 2 * DAY,
  kind: "therapy",
  bookedByClient: true,
  calendarId,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
  ...over,
});

const LISA = 1;
const MARK = 2;
const calendars = [
  { id: LISA, name: "Lisa" },
  { id: MARK, name: "Mark" },
];
const now = at("2026-12-10T12:00:00Z");

describe("therapistStatsReport", () => {
  const rows = [
    // Ann: 6 sessions with Lisa, weekly from 1 Sept to 6 Oct, then stops.
    ...[0, 1, 2, 3, 4, 5].map((w) => session(10 + w, "email:ann@x.ie", new Date(at("2026-09-01T10:00:00Z") + w * 7 * DAY).toISOString(), LISA)),
    // Bob: one session with Lisa, then moves to Mark a week later and keeps going.
    session(20, "email:bob@x.ie", "2026-09-10T10:00:00Z", LISA),
    session(21, "email:bob@x.ie", "2026-09-17T10:00:00Z", MARK),
    session(22, "email:bob@x.ie", "2026-12-01T10:00:00Z", MARK),
    session(23, "email:bob@x.ie", "2026-12-20T10:00:00Z", MARK),
    // Cy: one session with Lisa and never back.
    session(30, "email:cy@x.ie", "2026-09-20T10:00:00Z", LISA),
    // Dee: assessment with Lisa (doesn't count) and a phone-only client (left out).
    session(40, "email:dee@x.ie", "2026-09-05T10:00:00Z", LISA, { kind: "assessment", category: "assessment" }),
    session(50, "phone:353871234567", "2026-09-05T10:00:00Z", LISA),
  ];
  const report = therapistStatsReport({
    histories: buildHistories(rows),
    followups: new Map(),
    calendars,
    params: { range: { from: "2026-09-01", to: "2026-09-30" }, calendarId: LISA },
    now,
  });
  const lisa = report.therapists.find((t) => t.calendarId === LISA)!.figures;

  it("counts Lisa's clients and sessions in the dates", () => {
    expect(lisa.clients).toBe(3);
    expect(lisa.newClients).toBe(3);
    // Ann's 5 sessions are 1, 8, 15, 22, 29 Sept: all in September.
    expect(lisa.sessions).toBe(7);
  });

  it("splits retention into retained, moved and churned", () => {
    // Ann's last September session (29 Sept): next one 6 Oct, so retained.
    expect(lisa.retained).toBe(1);
    expect(lisa.moved).toBe(1);
    expect(lisa.churned).toBe(1);
    expect(lisa.retentionRate).toBeCloseTo(1 / 3);
    expect(lisa.churnRate).toBeCloseTo(1 / 3);
    expect(lisa.movedRate).toBeCloseTo(1 / 3);
  });

  it("counts retention month by month over longer dates", () => {
    const long = therapistStatsReport({
      histories: buildHistories(rows),
      followups: new Map(),
      calendars,
      params: { range: { from: "2026-09-01", to: "2026-12-10" }, calendarId: null },
      now,
    });
    const l = long.therapists.find((t) => t.calendarId === LISA)!.figures;
    // Ann: September retained (came back 6 Oct), October churned (last session 6 Oct).
    expect(l.retained).toBe(1);
    expect(l.churned).toBe(2);
    expect(l.moved).toBe(1);
    expect(lisa.secondSessionRate).toBeCloseTo(1 / 3);
  });

  it("averages finished clients' sessions", () => {
    // Ann 6 sessions (1 Sept to 6 Oct), Bob 1, Cy 1.
    expect(lisa.finished).toBe(3);
    expect(lisa.sessionsPerClient).toBeCloseTo(8 / 3);
    expect(lisa.ongoing).toBe(0);
    const courses = Object.fromEntries(lisa.courses.map((c) => [`${c.from}-${c.to}`, c.clients]));
    expect(courses["1-1"]).toBe(2);
    expect(courses["4-7"]).toBe(1);
  });

  it("pays the September sessions at the standard rates", () => {
    // Ann: sessions 1–3 at €40, 4–5 at €42; Bob and Cy at €40.
    expect(lisa.therapistPay).toBe(40 * 3 + 42 * 2 + 40 + 40);
  });

  it("compares with the Fettle average and shows Lisa's months", () => {
    const mark = report.therapists.find((t) => t.calendarId === MARK)!.figures;
    expect(mark.newClients).toBe(1);
    expect(mark.ongoing).toBe(1);
    expect(report.fettle.clients).toBe(4);
    expect(report.fettle.sessions).toBe(8);
    expect(report.series).toHaveLength(1);
    expect(report.series[0].figures.clients).toBe(3);
    expect(report.series[0].final).toBe(true);
  });

  it("uses a therapist's own rate", () => {
    const own = therapistStatsReport({
      histories: buildHistories(rows),
      followups: new Map(),
      calendars,
      params: { range: { from: "2026-09-01", to: "2026-09-30" }, calendarId: null },
      now,
      pay: new Map([[LISA, 50]]),
    });
    expect(own.therapists.find((t) => t.calendarId === LISA)!.figures.therapistPay).toBe(350);
    expect(own.series).toEqual([]);
  });
});

describe("parseTherapistStatsParams", () => {
  it("reads dates and an optional calendar", () => {
    expect(parseTherapistStatsParams(new URLSearchParams("from=2026-01-01&to=2026-06-30&calendar=7"))).toEqual({
      range: { from: "2026-01-01", to: "2026-06-30" },
      calendarId: 7,
    });
    expect(typeof parseTherapistStatsParams(new URLSearchParams("from=2026-06-01&to=2026-01-01"))).toBe("string");
    expect(typeof parseTherapistStatsParams(new URLSearchParams("from=2026-01-01&to=2026-02-01&calendar=x"))).toBe("string");
  });
});
