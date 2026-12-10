import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "./logic";
import type { MarketingDay } from "./marketing";
import { parsePayRows, parsePaymentRows, parseValueParams, standardPay, valueReport, type Payment } from "./value";

const at = (iso: string) => Date.parse(iso);
const session = (id: number, key: string, when: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  customerKey: key,
  at: at(when),
  createdAt: at(when) - 3 * 24 * 3600 * 1000,
  kind: "therapy",
  bookedByClient: true,
  calendarId: 1,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
  ...over,
});
const pay = (email: string, when: string, euros: number, kind: Payment["kind"] = "session"): Payment => ({
  at: at(when),
  email,
  amount: euros * 100,
  kind,
});
const spend = (day: string, amount: number, currency = "EUR"): MarketingDay => ({
  day,
  channel: "google",
  currency,
  spend: amount,
  impressions: 0,
  clicks: 0,
  outboundClicks: null,
  conversions: 0,
  conversionValue: null,
  campaigns: 1,
});

describe("valueReport", () => {
  const histories = buildHistories([
    // Ann: first booked 2 Oct (session 5 Oct), bundle on 6 Oct, session paid 20 Nov (outside 30 days).
    session(1, "email:ann@x.ie", "2026-10-05T10:00:00Z"),
    session(2, "email:ann@x.ie", "2026-11-20T10:00:00Z"),
    // Bob: first booked 9 Oct, paid nothing through Stripe.
    session(3, "email:bob@x.ie", "2026-10-12T10:00:00Z"),
    // Old client: first session in August, so not new in October.
    session(4, "email:old@x.ie", "2026-08-01T10:00:00Z"),
    session(5, "email:old@x.ie", "2026-10-15T10:00:00Z"),
    // No email: left out.
    session(6, "phone:353871234567", "2026-10-10T10:00:00Z"),
  ]);
  const payments = [
    pay("ann@x.ie", "2026-10-02T09:59:00Z", 95),
    pay("ann@x.ie", "2026-10-06T12:00:00Z", 528, "bundle"),
    pay("ann@x.ie", "2026-11-20T09:00:00Z", 95),
    pay("old@x.ie", "2026-10-15T09:00:00Z", 95),
  ];
  const report = valueReport({
    histories,
    payments,
    days: [spend("2026-10-01", 200), spend("2026-10-20", 100), spend("2026-10-21", 999, "GBP")],
    range: { from: "2026-10-01", to: "2026-11-30" },
    now: at("2026-12-10T00:00:00Z"),
  });

  it("counts each month's new clients and their first-30-day cash", () => {
    const oct = report.months[0];
    expect(oct.month).toBe("2026-10-01");
    expect(oct.newClients).toBe(2);
    expect(oct.paying).toBe(1);
    expect(oct.bundleBuyers).toBe(1);
    expect(oct.cash).toBe(623);
    expect(oct.cashByKind).toMatchObject({ session: 95, bundle: 528 });
    expect(oct.cashPerClient).toBe(311.5);
  });

  it("sets cost per client from spend plus VAT, in euros only", () => {
    const oct = report.months[0];
    expect(oct.spendIncVat).toBe(369);
    expect(oct.costPerClient).toBe(184.5);
    expect(oct.cashPayback).toBe(1.69);
  });

  it("takes therapist pay for the sessions held in the 30 days off the cash", () => {
    const oct = report.months[0];
    // Ann's 5 Oct and Bob's 12 Oct first sessions at the €40 standard rate; Ann's 20 Nov is outside her 30 days.
    expect(oct.sessions).toBe(2);
    expect(oct.therapistPay).toBe(80);
    expect(oct.grossProfit).toBe(543);
    expect(oct.grossProfitPerClient).toBe(271.5);
    expect(oct.payback).toBe(1.47);
  });

  it("uses each therapist's own pay where it's set", () => {
    const withPay = valueReport({
      histories,
      payments,
      days: [spend("2026-10-01", 300)],
      range: { from: "2026-10-01", to: "2026-10-31" },
      now: at("2026-12-10T00:00:00Z"),
      pay: parsePayRows([{ calendar_id: 1, pay_per_session: "60.00" }]),
    });
    expect(withPay.months[0].therapistPay).toBe(120);
  });

  it("doesn't count sessions that haven't happened yet", () => {
    const early = valueReport({ histories, payments, days: [], range: { from: "2026-10-01", to: "2026-10-31" }, now: at("2026-10-08T00:00:00Z") });
    expect(early.months[0].sessions).toBe(1);
  });

  it("marks months whose 30 days aren't over", () => {
    const partial = valueReport({
      histories,
      payments,
      days: [],
      range: { from: "2026-10-01", to: "2026-10-31" },
      now: at("2026-10-20T00:00:00Z"),
    });
    expect(partial.months[0].incomplete).toBe(true);
    expect(report.months[0].incomplete).toBe(false);
  });

  it("totals across months", () => {
    expect(report.months[1]).toMatchObject({ month: "2026-11-01", newClients: 0, cashPerClient: null, payback: null });
    expect(report.totals).toMatchObject({ newClients: 2, cash: 623 });
  });
});

describe("standard rates", () => {
  it("pays €40 for sessions 1–3, €42 for 4–7 and €45 from 8", () => {
    expect([1, 3, 4, 7, 8, 20].map(standardPay)).toEqual([40, 40, 42, 42, 45, 45]);
  });

  it("counts the session number with each therapist", () => {
    const rows = [
      ...[1, 2, 3, 4, 5].map((d) => session(100 + d, "email:cy@x.ie", `2026-10-0${d}T10:00:00Z`, { calendarId: 1 })),
      session(110, "email:cy@x.ie", "2026-10-06T10:00:00Z", { calendarId: 2 }),
    ];
    const r = valueReport({
      histories: buildHistories(rows),
      payments: [],
      days: [],
      range: { from: "2026-09-01", to: "2026-10-31" },
      now: at("2026-12-10T00:00:00Z"),
    });
    // Therapist 1: 40 + 40 + 40 + 42 + 42; therapist 2: first session, 40.
    expect(r.totals.therapistPay).toBe(244);
  });
});

describe("parsePaymentRows", () => {
  it("keeps euro payments with an email", () => {
    const rows = parsePaymentRows([
      [1, "a@x.ie", "eur", 9500, "session", "hub"],
      [2, "a@x.ie", "gbp", 9500, "session", "hub"],
      [3, null, "eur", 9500, "session", "hub"],
      [4, "a@x.ie", "eur", 100, "weird", "other"],
    ]);
    expect(rows).toEqual([
      { at: 1, email: "a@x.ie", amount: 9500, kind: "session" },
      { at: 4, email: "a@x.ie", amount: 100, kind: "other" },
    ]);
  });
});

describe("parseValueParams", () => {
  it("starts on the first of the month and caps the length", () => {
    expect(parseValueParams(new URLSearchParams("from=2026-10-15&to=2026-11-30"))).toEqual({
      range: { from: "2026-10-01", to: "2026-11-30" },
    });
    expect(typeof parseValueParams(new URLSearchParams("from=2020-01-01&to=2026-11-30"))).toBe("string");
  });
});
