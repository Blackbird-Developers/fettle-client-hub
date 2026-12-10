import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "./logic";
import type { MarketingDay } from "./marketing";
import { addMonthsMs, ltvMonths, ltvReport, parseLtvParams } from "./ltv";
import type { Payment } from "./value";

const at = (iso: string) => Date.parse(iso);
const DAY = 24 * 3600 * 1000;
const session = (id: number, key: string, when: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  customerKey: key,
  at: at(when),
  createdAt: at(when) - 2 * DAY,
  kind: "therapy",
  bookedByClient: true,
  calendarId: 1,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
  ...over,
});
const pay = (email: string, when: string, euros: number): Payment => ({
  at: at(when),
  email,
  amount: euros * 100,
  kind: "session",
});
const spend = (day: string, amount: number): MarketingDay => ({
  day,
  channel: "google",
  currency: "EUR",
  spend: amount,
  impressions: 0,
  clicks: 0,
  outboundClicks: null,
  conversions: 0,
  conversionValue: null,
  campaigns: 1,
});

describe("addMonthsMs and ltvMonths", () => {
  it("adds calendar months", () => {
    expect(new Date(addMonthsMs(at("2025-01-15T10:00:00Z"), 6)).toISOString()).toBe("2025-07-15T10:00:00.000Z");
  });
  it("lists the most recent starting months, oldest first", () => {
    expect(ltvMonths(3, at("2026-12-10T12:00:00Z"))).toEqual(["2026-10-01", "2026-11-01", "2026-12-01"]);
  });
  it("parses the cohort count", () => {
    expect(parseLtvParams(new URLSearchParams())).toEqual({ count: 36 });
    expect(parseLtvParams(new URLSearchParams("count=24"))).toEqual({ count: 24 });
    expect(typeof parseLtvParams(new URLSearchParams("count=7"))).toBe("string");
  });
});

describe("ltvReport", () => {
  const now = at("2026-12-10T12:00:00Z");
  // Two clients start in Jan 2025 (complete at 6 and 12 months, not 24).
  const rows = [
    // Ann: free call, then 5 sessions in her first 6 months and 2 more by month 9.
    session(1, "email:ann@x.ie", "2025-01-08T10:00:00Z", { kind: "intro", category: null }),
    ...[0, 1, 2, 3, 4].map((m) => session(10 + m, "email:ann@x.ie", `2025-0${2 + m}-01T10:00:00Z`)),
    session(20, "email:ann@x.ie", "2025-09-01T10:00:00Z"),
    session(21, "email:ann@x.ie", "2025-09-20T10:00:00Z"),
    // Bob: one session, never back.
    session(30, "email:bob@x.ie", "2025-01-20T10:00:00Z", { calendarId: 2 }),
    // No email: left out.
    session(40, "phone:353871234567", "2025-01-10T10:00:00Z"),
    // Started this month: in the range, nothing complete.
    session(50, "email:new@x.ie", "2026-12-03T10:00:00Z"),
  ];
  const payments = [
    pay("ann@x.ie", "2025-02-01T09:00:00Z", 500), // bundle-sized, month 0–1
    pay("ann@x.ie", "2025-09-01T09:00:00Z", 190),
    pay("bob@x.ie", "2025-01-20T09:00:00Z", 95),
  ];
  const report = ltvReport({
    histories: buildHistories(rows),
    payments,
    days: [spend("2025-01-10", 100)],
    params: { count: 24 },
    now,
  });
  const jan = report.cohorts.find((c) => c.month === "2025-01-01")!;

  it("counts each cohort's clients and their ad cost", () => {
    expect(report.cohorts).toHaveLength(24);
    expect(report.cohorts[0].month).toBe("2025-01-01");
    expect(jan.newClients).toBe(2);
    expect(report.unverified).toBe(1);
    // €100 + 23% VAT over 2 clients.
    expect(jan.costPerClient).toBe(61.5);
  });

  it("adds up sessions, cash and gross profit per horizon", () => {
    const six = jan.horizons[6];
    expect(six.complete).toBe(true);
    // Ann 5 + Bob 1 sessions (the free call doesn't count).
    expect(six.sessions).toBe(6);
    expect(six.sessionsPerClient).toBe(3);
    expect(six.sessionsPerStarter).toBe(3);
    expect(six.cashPerClient).toBe(297.5);
    // Pay: Ann 40×3 + 42×2 = 204, Bob 40 → 244 / 2 = 122.
    expect(six.therapistPayPerClient).toBe(122);
    expect(six.grossProfitPerClient).toBe(175.5);
    expect(six.ltvToCac).toBe(2.85);

    const twelve = jan.horizons[12];
    expect(twelve.sessions).toBe(8);
    expect(twelve.cashPerClient).toBe(392.5);
    // Ann's 6th and 7th sessions are paid €42.
    expect(twelve.therapistPayPerClient).toBe(164);
    expect(jan.horizons[24].complete).toBe(false);
  });

  it("averages only complete cohorts", () => {
    expect(report.average[6].cohorts).toBeGreaterThanOrEqual(1);
    expect(report.average[6].sessionsPerClient).toBe(3);
    expect(report.average[24].cohorts).toBe(0);
    expect(report.average[24].sessionsPerClient).toBeNull();
    expect(report.cohorts.at(-1)!.horizons[6].complete).toBe(false);
  });

  it("builds the curve and the 12-month spread", () => {
    expect(report.curve[0].month).toBe(1);
    // Month 1 includes the December starter? No: they haven't had a month yet.
    expect(report.curve[0].clients).toBe(2);
    expect(report.curve.find((p) => p.month === 12)!.sessionsPerClient).toBe(4);
    const spread = Object.fromEntries(report.spread.map((b) => [`${b.from}-${b.to}`, b.clients]));
    expect(spread["1-1"]).toBe(1);
    expect(spread["4-7"]).toBe(1);
  });

  it("leaves cash out for months before the Stripe copy starts", () => {
    const partial = ltvReport({
      histories: buildHistories(rows),
      payments,
      days: [],
      params: { count: 24 },
      now,
      paymentsFrom: "2025-03-01",
    });
    const c = partial.cohorts.find((x) => x.month === "2025-01-01")!;
    expect(c.cashKnown).toBe(false);
    expect(c.horizons[6].cashPerClient).toBeNull();
    expect(c.horizons[6].sessionsPerClient).toBe(3);
  });

  it("uses a therapist's own rate", () => {
    const own = ltvReport({
      histories: buildHistories(rows),
      payments,
      days: [],
      params: { count: 24 },
      now,
      pay: new Map([[1, 50]]),
    });
    // Ann 5 × 50 + Bob 40 = 290 / 2.
    expect(own.cohorts[0].horizons[6].therapistPayPerClient).toBe(145);
  });
});
