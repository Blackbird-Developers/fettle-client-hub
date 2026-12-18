import { describe, expect, it } from "vitest";
import {
  type ReconAppointment,
  type ReconPayment,
  deadlineFor,
  euros,
  fromAcuity,
  monthOf,
  monthlyTotals,
  monthsUpTo,
  parseReconData,
  reconcile,
  totalsOf,
} from "./logic.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-18T12:00:00Z");

function appt(overrides: Partial<ReconAppointment> = {}): ReconAppointment {
  return {
    id: 1,
    customerKey: "email:aoife@example.com",
    email: "Aoife@Example.com",
    phone: "087 123 4567",
    firstName: "Aoife",
    lastName: "Byrne",
    type: "Individual Session with Jane Topkin",
    kind: "therapy",
    calendarId: 3,
    calendar: "Jane Topkin",
    at: NOW - 3 * DAY,
    createdAt: NOW - 20 * DAY,
    priceCents: 9500,
    amountPaidCents: 0,
    acuityPaid: false,
    certificate: null,
    bundleNote: false,
    paymentRef: null,
    labels: [],
    bookingSource: "main_account",
    paymentFieldsRead: true,
    referralCredit: false,
    ...overrides,
  };
}

function payment(overrides: Partial<ReconPayment> = {}): ReconPayment {
  return {
    id: "pi_1",
    created: NOW - 10 * DAY,
    email: "aoife@example.com",
    amountCents: 9500,
    kind: "session",
    origin: "other",
    appointmentId: null,
    ...overrides,
  };
}

const one = (a: ReconAppointment, p: ReconPayment[] = [], now = NOW) => reconcile([a], p, now)[0];

describe("reconcile: unpaid sessions by time", () => {
  it("is orange while there are more than 48 hours to go", () => {
    const row = one(appt({ at: NOW + 3 * DAY }));
    expect(row).toMatchObject({ status: "in_time", colour: "orange", paidBy: null });
  });

  it("turns red once under 48 hours to go", () => {
    expect(one(appt({ at: NOW + 47 * HOUR }))).toMatchObject({ status: "overdue", colour: "red" });
    expect(one(appt({ at: NOW + 49 * HOUR }))).toMatchObject({ status: "in_time" });
  });

  it("is red when the session time has passed and nothing was paid", () => {
    expect(one(appt())).toMatchObject({ status: "held_unpaid", colour: "red" });
  });

  it("counts a booking made inside 48 hours as overdue straight away", () => {
    const row = one(appt({ at: NOW + 20 * HOUR, createdAt: NOW - HOUR }));
    expect(row.status).toBe("overdue");
    expect(row.deadline).toBe(NOW + 20 * HOUR);
  });
});

describe("reconcile: how a session counts as paid", () => {
  it("takes a Stripe payment tagged with the appointment first", () => {
    const row = one(appt(), [payment({ id: "pi_tag", appointmentId: 1, email: "other@example.com" })]);
    expect(row).toMatchObject({ status: "paid", colour: "green", paidBy: "stripe_booking", paymentId: "pi_tag" });
  });

  it("takes the payment id in the notes, even before the Stripe copy has it", () => {
    const found = one(appt({ paymentRef: "pi_web" }), [payment({ id: "pi_web", email: null })]);
    expect(found).toMatchObject({ paidBy: "stripe_note", paymentId: "pi_web", check: false, onTime: true });

    const missing = one(appt({ paymentRef: "pi_new" }));
    expect(missing).toMatchObject({ status: "paid", paidBy: "stripe_note", paymentId: "pi_new", check: true });
  });

  it("counts a bundle code Acuity accepted, and My Fettle's bundle note", () => {
    expect(one(appt({ certificate: "ABC123", acuityPaid: true })).paidBy).toBe("bundle");
    expect(one(appt({ bundleNote: true })).paidBy).toBe("bundle");
  });

  it("still asks for payment when a discount code leaves something to pay", () => {
    expect(one(appt({ certificate: "SAVE20", acuityPaid: false, priceCents: 7600 })).status).toBe("held_unpaid");
  });

  it("counts referral credit as paid", () => {
    expect(one(appt({ referralCredit: true }))).toMatchObject({ status: "paid", paidBy: "referral_credit" });
  });

  it("leaves free and insurer-billed sessions grey", () => {
    expect(one(appt({ priceCents: 0 }))).toMatchObject({ status: "no_charge", colour: "grey" });
    expect(one(appt({ type: "Laya Healthcare Session with Jane" }))).toMatchObject({ status: "insurer" });
    // An insurance-plan bundle is paid by the client.
    expect(one(appt({ type: "Laya Insurance Plan Session" })).status).toBe("held_unpaid");
  });

  it("matches the client's own payment by email, case and spaces aside", () => {
    const row = one(appt({ email: " AOIFE@example.com " }), [payment({ created: NOW - 5 * DAY })]);
    expect(row).toMatchObject({ status: "paid", paidBy: "stripe_email", paidAt: NOW - 5 * DAY, onTime: true });
  });

  it("marks a payment after the deadline as paid late", () => {
    const row = one(appt(), [payment({ created: NOW - 3 * DAY - HOUR })]);
    expect(row).toMatchObject({ status: "paid", onTime: false });
  });

  it("doesn't use a bundle purchase, a too-small payment or one outside the window", () => {
    expect(one(appt(), [payment({ kind: "bundle" })]).status).toBe("held_unpaid");
    expect(one(appt(), [payment({ amountCents: 5000 })]).status).toBe("held_unpaid");
    // Made more than 2 days before the booking.
    expect(one(appt(), [payment({ created: NOW - 23 * DAY })]).status).toBe("held_unpaid");
    // More than 60 days after the session.
    expect(one(appt({ at: NOW - 70 * DAY, createdAt: NOW - 80 * DAY }), [payment({ created: NOW - 5 * DAY })]).status)
      .toBe("held_unpaid");
    // Not made yet.
    expect(one(appt({ at: NOW + 5 * DAY }), [payment({ created: NOW + HOUR })]).status).toBe("in_time");
  });

  it("lets one payment cover one session, oldest session first", () => {
    const rows = reconcile(
      [appt({ id: 1, at: NOW - 10 * DAY, createdAt: NOW - 30 * DAY }), appt({ id: 2, at: NOW - 3 * DAY })],
      [payment({ created: NOW - 15 * DAY })],
      NOW
    );
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      [1, "paid"],
      [2, "held_unpaid"],
    ]);
  });

  it("lets a larger payment cover two sessions", () => {
    const rows = reconcile(
      [appt({ id: 1, at: NOW - 10 * DAY, createdAt: NOW - 30 * DAY }), appt({ id: 2, at: NOW - 3 * DAY })],
      [payment({ created: NOW - 15 * DAY, amountCents: 19000 })],
      NOW
    );
    expect(rows.map((r) => r.status)).toEqual(["paid", "paid"]);
  });

  it("keeps a payment tagged for another booked session away from email matching", () => {
    const rows = reconcile(
      [appt({ id: 1 }), appt({ id: 2, at: NOW + 5 * DAY })],
      [payment({ id: "pi_for_2", appointmentId: 2 })],
      NOW
    );
    expect(rows.map((r) => [r.id, r.status, r.paidBy])).toEqual([
      [1, "held_unpaid", null],
      [2, "paid", "stripe_booking"],
    ]);
  });

  it("falls back to Acuity's record, flagged for a person to check", () => {
    // Fettle marks these paid once they've found the payment in Stripe: trusted, no check.
    expect(one(appt({ amountPaidCents: 9500 }))).toMatchObject({ status: "paid", paidBy: "acuity", check: false, note: null });
    expect(one(appt({ acuityPaid: true }))).toMatchObject({ status: "paid", paidBy: "acuity", check: false, note: null });
  });

  it("says when the payment fields haven't been read yet", () => {
    expect(one(appt({ paymentFieldsRead: false }))).toMatchObject({ status: "unknown", colour: "grey" });
    expect(one(appt({ priceCents: null })).status).toBe("unknown");
  });
});

describe("summaries", () => {
  it("adds up statuses and amounts", () => {
    const rows = reconcile(
      [
        appt({ id: 1 }),
        appt({ id: 2, at: NOW + 5 * DAY }),
        appt({ id: 3, at: NOW + DAY }),
        appt({ id: 4, email: "b@example.com", at: NOW - 2 * DAY }),
        appt({ id: 5, email: "c@example.com", priceCents: 0 }),
      ],
      [payment({ email: "b@example.com", created: NOW - 9 * DAY })],
      NOW
    );
    expect(totalsOf(rows)).toMatchObject({
      sessions: 5,
      paid: 1,
      paidOnTime: 1,
      heldUnpaid: 1,
      inTime: 1,
      overdue: 1,
      noCharge: 1,
      heldUnpaidCents: 9500,
      dueCents: 19000,
    });
  });

  it("groups by Dublin month", () => {
    expect(monthOf(Date.parse("2026-11-30T23:30:00Z"))).toBe("2026-11");
    expect(monthOf(Date.parse("2026-07-31T23:30:00Z"))).toBe("2026-08"); // summer time
    expect(monthsUpTo("2026-02", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
    const rows = reconcile([appt({ id: 1, at: Date.parse("2026-11-10T10:00:00Z") })], [], NOW);
    const months = monthlyTotals(rows, ["2026-11", "2026-12"]);
    expect(months.map((m) => [m.month, m.heldUnpaid])).toEqual([
      ["2026-11", 1],
      ["2026-12", 0],
    ]);
  });

  it("formats euros", () => {
    expect(euros(9500)).toBe("€95");
    expect(euros(123450)).toBe("€1,234.50");
  });

  it("puts the deadline 48 hours before, or at the start for a late booking", () => {
    expect(deadlineFor({ at: NOW, createdAt: NOW - 10 * DAY })).toBe(NOW - 48 * HOUR);
    expect(deadlineFor({ at: NOW, createdAt: NOW - HOUR })).toBe(NOW);
    expect(deadlineFor({ at: NOW, createdAt: null })).toBe(NOW - 48 * HOUR);
  });
});

describe("parseReconData", () => {
  it("reads the compact rows and skips bad ones", () => {
    const data = parseReconData({
      appointments: [
        [7, "email:a@b.ie", "a@b.ie", null, "Ann", null, "Session", "therapy", 3, "Jane", NOW, NOW - DAY, 9500, 0,
          false, "", false, null, ["Card Declined", ""], "team", true, false],
        [8, "email:a@b.ie", "a@b.ie", null, null, null, "Chat", "excluded", 3, "Jane", NOW, null],
        ["bad"],
      ],
      payments: [
        ["pi_1", NOW, " A@B.ie ", 9500, "session", "hub", 7],
        ["pi_2", NOW, null, 0, "session", "hub", null],
      ],
    });
    expect(data.appointments).toHaveLength(1);
    expect(data.appointments[0]).toMatchObject({ id: 7, certificate: null, labels: ["Card Declined"], paymentFieldsRead: true });
    expect(data.payments).toEqual([
      { id: "pi_1", created: NOW, email: "a@b.ie", amountCents: 9500, kind: "session", origin: "hub", appointmentId: 7 },
    ]);
  });
});

describe("fromAcuity", () => {
  const base = {
    id: 77,
    firstName: "Aoife",
    lastName: "Byrne",
    email: "Aoife@Example.com",
    phone: "087 123 4567",
    datetime: "2026-12-18T15:00:00+0000",
    datetimeCreated: "2026-12-01T09:00:00+0000",
    type: "Individual Therapy Session",
    calendar: "Jane Topkin",
    calendarID: 3,
    canceled: false,
    price: "95.00",
    priceSold: "85.50",
    paid: "no",
    amountPaid: "0.00",
    certificate: null,
    notes: "Stripe payment id: pi_3AbC123",
    labels: [{ id: 1, name: "Card Declined" }],
  };

  it("reads the payment fields Acuity has now, preferring the price sold", () => {
    expect(fromAcuity(base as never)).toMatchObject({
      id: 77,
      customerKey: "email:aoife@example.com",
      kind: "therapy",
      calendarId: 3,
      at: Date.parse("2026-12-18T15:00:00Z"),
      createdAt: Date.parse("2026-12-01T09:00:00Z"),
      priceCents: 8550,
      amountPaidCents: 0,
      acuityPaid: false,
      paymentRef: "pi_3AbC123",
      bundleNote: false,
      labels: ["Card Declined"],
      paymentFieldsRead: true,
      referralCredit: false,
    });
  });

  it("skips cancelled bookings and anything that isn't a session", () => {
    expect(fromAcuity({ ...base, canceled: true } as never)).toBeNull();
    expect(fromAcuity({ ...base, type: "Let's Talk: free consultation" } as never)).toBeNull();
  });
});
