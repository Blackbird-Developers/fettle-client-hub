import { describe, expect, it } from "vitest";
import {
  APPOINTMENT_HISTORY_START,
  FEE_HISTORY_START,
  appointmentRefillRanges,
  feeRefillRanges,
  backfillRanges,
  nextBackfilledFrom,
  paymentKind,
  recentWindow,
  toPaymentRow,
  type StripePaymentIntent,
} from "./logic";

const pi = (over: Partial<StripePaymentIntent> = {}): StripePaymentIntent => ({
  id: "pi_1",
  status: "succeeded",
  created: Date.parse("2026-11-02T10:00:00Z") / 1000,
  currency: "eur",
  amount_received: 52800,
  description: "[MyFettleHub] 6 Session Bundle - 6 therapy sessions - Ann Byrne",
  receipt_email: " Ann@Example.ie ",
  metadata: {},
  latest_charge: { amount_refunded: 0 },
  ...over,
});

describe("toPaymentRow", () => {
  it("keeps the amount, refund, origin and kind, and no name or description", () => {
    const row = toPaymentRow(pi({ latest_charge: { amount_refunded: 9500 } }), "now")!;
    expect(row).toMatchObject({
      id: "pi_1",
      email: "ann@example.ie",
      amount_received: 52800,
      amount_refunded: 9500,
      origin: "hub",
      kind: "bundle",
    });
    expect(JSON.stringify(row)).not.toMatch(/Byrne/);
  });

  it("skips payments that took no money", () => {
    expect(toPaymentRow(pi({ status: "requires_payment_method" }), "now")).toBeNull();
    expect(toPaymentRow(pi({ amount_received: 0 }), "now")).toBeNull();
  });

  it("prefers the metadata email and caps refunds at the amount", () => {
    const row = toPaymentRow(
      pi({ metadata: { email: "b@x.ie" }, latest_charge: { amount_refunded: 999999 } }),
      "now"
    )!;
    expect(row.email).toBe("b@x.ie");
    expect(row.amount_refunded).toBe(52800);
  });
});

describe("paymentKind", () => {
  it("reads what the payment was for", () => {
    expect(paymentKind("[MyFettleHub] Individual Therapy with Ann - 02/11/2026", {})).toBe("session");
    expect(paymentKind("[MyFettleHub] Settle unpaid session: Therapy", {})).toBe("session");
    expect(paymentKind("[Website] Couples 3 x 60 min", {})).toBe("bundle");
    expect(paymentKind("[Website] ADHD Assessment - stage 2", {})).toBe("assessment");
    expect(paymentKind("[Website] Psychiatry review", {})).toBe("psychiatry");
    expect(paymentKind("Invoice 123", {})).toBe("other");
  });
});

describe("history copy", () => {
  it("works back in 30-day ranges and only moves on when ranges join up", () => {
    const ranges = backfillRanges(null, "2026-12-11", 2);
    expect(ranges).toEqual([
      ["2026-08-13", "2026-09-11"],
      ["2026-07-14", "2026-08-12"],
    ]);
    expect(nextBackfilledFrom(null, "2026-12-11", "2026-08-13", "2026-09-11")).toBe("2026-08-13");
    expect(nextBackfilledFrom("2026-08-13", "2026-12-11", "2026-06-01", "2026-06-30")).toBe("2026-08-13");
  });
});

describe("acuity_appointment_id", () => {
  it("keeps the appointment a My Fettle payment names, and nothing else", () => {
    expect(toPaymentRow(pi({ metadata: { acuity_appointment_id: "1534321234" } }), "now")!.acuity_appointment_id).toBe(
      1534321234
    );
    expect(toPaymentRow(pi({ metadata: { acuity_appointment_id: "abc" } }), "now")!.acuity_appointment_id).toBeNull();
    expect(toPaymentRow(pi(), "now")!.acuity_appointment_id).toBeNull();
  });
});

describe("refresh and refill windows", () => {
  it("re-copies the last 3 days every 30 minutes", () => {
    expect(recentWindow("2026-12-18")).toEqual({ minDate: "2026-12-16", maxDate: "2026-12-18" });
  });

  it("refills the appointment id back to APPOINTMENT_HISTORY_START, then stops", () => {
    const ranges = appointmentRefillRanges(null, "2026-12-18");
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges[ranges.length - 1][0]).toBe(APPOINTMENT_HISTORY_START);
    expect(appointmentRefillRanges(APPOINTMENT_HISTORY_START, "2026-12-18")).toEqual([]);
  });
});

describe("Stripe fee", () => {
  it("reads the fee from the charge's balance transaction", () => {
    const row = toPaymentRow(pi({ latest_charge: { amount_refunded: 0, balance_transaction: { fee: 1029 } } }), "now")!;
    expect(row.fee).toBe(1029);
  });

  it("leaves the fee unknown when the balance transaction wasn't read", () => {
    expect(toPaymentRow(pi({ latest_charge: { amount_refunded: 0, balance_transaction: "txn_1" } }), "now")!.fee).toBeNull();
    expect(toPaymentRow(pi({ latest_charge: "ch_1" }), "now")!.fee).toBeNull();
  });

  it("refills fees newest first back to the start of the history", () => {
    const ranges = feeRefillRanges(null, "2026-12-18");
    expect(ranges[0]).toEqual(["2026-08-20", "2026-09-18"]);
    expect(ranges).toHaveLength(24);
    const last = feeRefillRanges("2019-01-20", "2026-12-18");
    expect(last).toEqual([[FEE_HISTORY_START, "2019-01-19"]]);
    expect(feeRefillRanges(FEE_HISTORY_START, "2026-12-18")).toEqual([]);
  });
});
