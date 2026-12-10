import { describe, expect, it } from "vitest";
import { backfillRanges, nextBackfilledFrom, paymentKind, toPaymentRow, type StripePaymentIntent } from "./logic";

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
