import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "../admin-analytics/logic";
import {
  firstSessionBookings,
  LINKS_TAGGED_FROM,
  OUTCOME_DAYS,
  parseFirstSessionRows,
  taggedBookingIds,
} from "./firstSession";

// Made-up clients only.
const at = (iso: string) => Date.parse(iso);
const HOUR = 3600 * 1000;
const session = (id: number, key: string, when: string, over: Partial<SessionRow> = {}): SessionRow => ({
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
const row = (sessionId: number, key: string, created: string, over: Record<string, unknown> = {}) => ({
  session_id: sessionId,
  customer_key: key,
  calendar_id: 1,
  arm: "email",
  status: "sent",
  created_at: created,
  ...over,
});

const from = at("2026-12-01T00:00:00Z");
const to = at("2027-01-01T00:00:00Z");
const asOf = at("2027-01-03T12:00:00Z");

describe("first-session email bookings", () => {
  const raw = [
    // Ann: emailed 20 Dec, booked a time from the email 2 hours later, same therapist.
    row(1, "email:ann@x.ie", "2026-12-20T18:00:00Z"),
    // Bob: emailed 20 Dec, booked by phone 3 days later with another therapist.
    row(10, "email:bob@x.ie", "2026-12-20T18:00:00Z"),
    // Cy: emailed 18 Dec (before the links were tagged), booked through a link anyway.
    row(20, "email:cy@x.ie", "2026-12-18T12:00:00Z"),
    // Dee: emailed 22 Dec, nothing booked yet: still inside 30 days.
    row(30, "email:dee@x.ie", "2026-12-22T12:00:00Z"),
    // Eve: emailed 1 Dec (untagged links), booked 2 Jan (outside 30 days): settled, not booked.
    row(40, "email:eve@x.ie", "2026-12-01T09:00:00Z"),
    // Fay: emailed, but the booking she made was cancelled.
    row(50, "email:fay@x.ie", "2026-12-21T12:00:00Z"),
    // Gus and Hal: held out. Gus booked again; Hal hasn't yet.
    row(60, "email:gus@x.ie", "2026-12-20T18:00:00Z", { arm: "holdout", status: "held_out" }),
    row(70, "email:hal@x.ie", "2026-12-24T12:00:00Z", { arm: "holdout", status: "held_out" }),
    // A failed send, one still being sent, and one outside the dates.
    row(80, "email:ivy@x.ie", "2026-12-20T18:00:00Z", { status: "failed" }),
    row(85, "email:jo@x.ie", "2027-01-03T11:00:00Z", { status: "claimed" }),
    row(90, "email:kim@x.ie", "2026-11-20T18:00:00Z"),
    // Malformed rows are skipped.
    row(99, "email:lou@x.ie", "2026-12-20T18:00:00Z", { arm: "maybe" }),
    { session_id: null, customer_key: "email:mo@x.ie", arm: "email", status: "sent", created_at: "2026-12-20T18:00:00Z" },
    null,
  ];
  const histories = buildHistories([
    session(1, "email:ann@x.ie", "2026-12-20T16:00:00Z"),
    session(2, "email:ann@x.ie", "2026-12-27T16:00:00Z", { createdAt: at("2026-12-20T20:00:00Z") }),
    session(10, "email:bob@x.ie", "2026-12-20T16:00:00Z"),
    session(11, "email:bob@x.ie", "2027-01-05T16:00:00Z", { calendarId: 2, createdAt: at("2026-12-23T10:00:00Z") }),
    session(20, "email:cy@x.ie", "2026-12-18T10:00:00Z"),
    session(21, "email:cy@x.ie", "2026-12-26T10:00:00Z", { createdAt: at("2026-12-18T15:00:00Z") }),
    session(30, "email:dee@x.ie", "2026-12-22T10:00:00Z"),
    session(40, "email:eve@x.ie", "2026-11-30T16:00:00Z"),
    session(41, "email:eve@x.ie", "2027-01-09T16:00:00Z", { createdAt: at("2027-01-02T10:00:00Z") }),
    session(50, "email:fay@x.ie", "2026-12-21T10:00:00Z"),
    session(51, "email:fay@x.ie", "2026-12-28T10:00:00Z", { canceled: true, createdAt: at("2026-12-21T14:00:00Z") }),
    session(60, "email:gus@x.ie", "2026-12-20T16:00:00Z"),
    session(61, "email:gus@x.ie", "2026-12-30T16:00:00Z", { createdAt: at("2026-12-22T10:00:00Z") }),
    session(70, "email:hal@x.ie", "2026-12-24T10:00:00Z"),
  ]);
  // Ann's and Cy's bookings came through the email's links; 999 is someone else's.
  const tagged = taggedBookingIds([{ booking_id: "2" }, { booking_id: 21 }, { booking_id: "999" }, { booking_id: null }, {}]);

  it("reads the rows and the tagged bookings", () => {
    expect(parseFirstSessionRows(raw).map((r) => r.sessionId)).toEqual([1, 10, 20, 30, 40, 50, 60, 70, 80, 85, 90]);
    expect([...tagged]).toEqual([2, 21, 999]);
    expect(parseFirstSessionRows("nope")).toEqual([]);
  });

  it("counts who booked again, how, and the group without the email", () => {
    const summary = firstSessionBookings({ records: parseFirstSessionRows(raw), histories, taggedBookings: tagged, from, to, asOf });
    expect(summary).toEqual({
      email: { clients: 6, booked: 3, waiting: 2, viaLinks: 2, sameTherapist: 2, untagged: 2 },
      holdout: { clients: 2, booked: 1, waiting: 1 },
      failed: 1,
      outcomeDays: OUTCOME_DAYS,
      linksTaggedFrom: LINKS_TAGGED_FROM,
      minToCompare: 30,
      dataAsOf: "2027-01-03T12:00:00.000Z",
    });
  });

  it("keeps to the dates", () => {
    const summary = firstSessionBookings({
      records: parseFirstSessionRows(raw),
      histories,
      taggedBookings: tagged,
      from: at("2026-11-01T00:00:00Z"),
      to: at("2026-12-01T00:00:00Z"),
      asOf,
    });
    expect(summary.email).toEqual({ clients: 1, booked: 0, waiting: 0, viaLinks: 0, sameTherapist: 0, untagged: 1 });
    expect(summary.holdout.clients).toBe(0);
  });

  it("doesn't count a booking made after the 30 days, or an earlier session", () => {
    const records = parseFirstSessionRows([row(1, "email:ann@x.ie", "2026-12-20T18:00:00Z")]);
    const late = buildHistories([
      session(1, "email:ann@x.ie", "2026-12-20T16:00:00Z"),
      session(2, "email:ann@x.ie", "2026-12-15T16:00:00Z", { createdAt: at("2026-12-10T10:00:00Z") }),
      session(3, "email:ann@x.ie", "2027-02-01T16:00:00Z", { createdAt: at("2027-01-25T10:00:00Z") }),
    ]);
    const summary = firstSessionBookings({ records, histories: late, taggedBookings: new Set(), from, to, asOf: at("2027-02-01T00:00:00Z") });
    expect(summary.email).toMatchObject({ clients: 1, booked: 0, waiting: 0 });
  });
});
