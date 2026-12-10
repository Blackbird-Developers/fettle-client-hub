import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "./logic";
import { notBookedReport, parseNotBookedParams } from "./notBooked";

const at = (iso: string) => Date.parse(iso);
const HOUR = 3600 * 1000;
const session = (
  id: number,
  key: string,
  when: string,
  over: Partial<SessionRow> = {},
): SessionRow => ({
  id,
  customerKey: key,
  at: at(when),
  createdAt: at(when) - 72 * HOUR,
  kind: "therapy",
  bookedByClient: true,
  calendarId: 1,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
  ...over,
});
const calendars = [
  { id: 1, name: "Lisa" },
  { id: 2, name: "Mark" },
];
const now = at("2026-12-10T12:00:00Z");

describe("notBookedReport", () => {
  const rows = [
    // Ann: 3 sessions, the last on 1 Dec, nothing booked since.
    session(1, "email:ann@x.ie", "2026-11-17T10:00:00Z"),
    session(2, "email:ann@x.ie", "2026-11-24T10:00:00Z"),
    session(3, "email:ann@x.ie", "2026-12-01T10:00:00Z"),
    // Bob: session 2 Dec, booked the next one 3 hours later: booked back.
    session(10, "email:bob@x.ie", "2026-12-02T10:00:00Z"),
    session(11, "email:bob@x.ie", "2026-12-16T10:00:00Z", {
      createdAt: at("2026-12-02T13:00:00Z"),
    }),
    // Cy: bundle session 3 Dec with Mark, booked again 5 days later: booked late.
    session(20, "email:cy@x.ie", "2026-11-20T10:00:00Z", { calendarId: 2 }),
    session(21, "email:cy@x.ie", "2026-12-03T10:00:00Z", { calendarId: 2 }),
    session(22, "email:cy@x.ie", "2026-12-15T10:00:00Z", {
      calendarId: 2,
      createdAt: at("2026-12-08T09:00:00Z"),
    }),
    // Dee: session this morning, still has time.
    session(30, "email:dee@x.ie", "2026-12-10T09:00:00Z"),
    // Eve: already booked weeks ahead before her session: booked back.
    session(40, "email:eve@x.ie", "2026-12-04T10:00:00Z"),
    session(41, "email:eve@x.ie", "2026-12-18T10:00:00Z", {
      createdAt: at("2026-11-20T10:00:00Z"),
    }),
    // No email: left out.
    session(50, "phone:353871234567", "2026-12-01T10:00:00Z"),
    // Free call only: not a paid session.
    session(60, "email:fay@x.ie", "2026-12-01T10:00:00Z", {
      kind: "intro",
      category: null,
    }),
  ];
  const report = notBookedReport({
    histories: buildHistories(rows),
    calendars,
    bundleSessionIds: new Set([21]),
    params: {
      range: { from: "2026-12-01", to: "2026-12-10" },
      calendarId: null,
    },
    now,
  });

  it("lists clients who didn't book within 24 hours, not booked first", () => {
    expect(report.rows.map((r) => r.customerKey)).toEqual([
      "email:ann@x.ie",
      "email:cy@x.ie",
    ]);
    const ann = report.rows[0];
    expect(ann).toMatchObject({
      status: "not_booked",
      therapist: "Lisa",
      sessions: 3,
      sessionsWithTherapist: 3,
      bundle: "none",
      sessionId: 3,
    });
    const cy = report.rows[1];
    expect(cy).toMatchObject({
      status: "booked_late",
      therapist: "Mark",
      sessions: 2,
      bundle: "using",
    });
    expect(cy.bookedAt).toBe(at("2026-12-08T09:00:00Z"));
  });

  it("counts the book-back rate", () => {
    expect(report.totals).toMatchObject({
      checked: 4,
      bookedBack: 2,
      notBooked: 1,
      bookedLate: 1,
      waiting: 1,
      unverified: 1,
    });
    expect(report.totals.bookBackRate).toBe(0.5);
    expect(report.therapists.map((t) => t.name)).toEqual(["Lisa", "Mark"]);
  });

  it("filters by therapist and marks earlier bundles", () => {
    const mark = notBookedReport({
      histories: buildHistories(rows),
      calendars,
      bundleSessionIds: new Set([20]),
      params: {
        range: { from: "2026-12-01", to: "2026-12-10" },
        calendarId: 2,
      },
      now,
    });
    expect(mark.rows).toHaveLength(1);
    expect(mark.rows[0].bundle).toBe("had");
    expect(mark.therapists).toHaveLength(2);
  });

  it("parses its params", () => {
    expect(
      parseNotBookedParams(
        new URLSearchParams("from=2026-12-01&to=2026-12-10"),
      ),
    ).toEqual({
      range: { from: "2026-12-01", to: "2026-12-10" },
      calendarId: null,
    });
    expect(
      typeof parseNotBookedParams(
        new URLSearchParams("from=2026-12-10&to=2026-12-01"),
      ),
    ).toBe("string");
  });
});
