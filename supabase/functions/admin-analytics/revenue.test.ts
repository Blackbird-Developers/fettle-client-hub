import { describe, expect, it } from "vitest";
import { buildHistories, type SessionRow } from "./logic";
import {
  MONTHLY_TARGET,
  addMonths,
  classifyPayments,
  clientStarts,
  dublinStartMs,
  groupingFor,
  matchOrderEmails,
  netCents,
  parseAcuityOrders,
  parseRevenueParams,
  parseRevenuePayments,
  periodSummary,
  rangeTarget,
  revenueBuckets,
  revenueReport,
  thisMonth,
  totalsForRange,
  zonedTimeMs,
  type RevenuePayment,
} from "./revenue";

// Sample data only.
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
/** A payment of `euros`, no fee unless given (cents). */
const pay = (email: string | null, when: string, euros: number, fee: number | null = 0, refunded = 0): RevenuePayment => ({
  at: at(when),
  email,
  gross: euros * 100,
  refunded: refunded * 100,
  fee,
});

describe("parsing", () => {
  it("keeps euro payments with their refunds and fee, with or without an email", () => {
    const rows = [
      [at("2026-12-01T10:00:00Z"), "Ann@Example.com ", "eur", 9500, 0, 158],
      [at("2026-12-01T11:00:00Z"), null, "eur", 34000, 34000, 535],
      [at("2026-12-01T11:30:00Z"), "dee@example.com", "eur", 9500, 0, null],
      [at("2026-12-01T12:00:00Z"), "bob@example.com", "gbp", 9500, 0, 150],
      [at("2026-12-01T13:00:00Z"), "cat@example.com", "eur", 0, 0, 0],
      "junk",
    ];
    expect(parseRevenuePayments(rows)).toEqual([
      { at: at("2026-12-01T10:00:00Z"), email: "ann@example.com", gross: 9500, refunded: 0, fee: 158 },
      { at: at("2026-12-01T11:00:00Z"), email: null, gross: 34000, refunded: 34000, fee: 535 },
      { at: at("2026-12-01T11:30:00Z"), email: "dee@example.com", gross: 9500, refunded: 0, fee: null },
    ]);
  });

  it("takes refunds and the fee off, and keeps the fee on a refunded payment", () => {
    expect(netCents(pay("a@example.com", "2026-12-01T10:00:00Z", 95, 158))).toBe(9342);
    expect(netCents(pay("a@example.com", "2026-12-01T10:00:00Z", 340, 535, 340))).toBe(-535);
    expect(netCents(pay("a@example.com", "2026-12-01T10:00:00Z", 95, null))).toBe(9500);
  });

  it("reads Acuity orders with a time, total and email", () => {
    const orders = parseAcuityOrders([
      // Chicago time: 05:02 there is 11:02 UTC in December.
      { id: 1, time: "2026-12-01 05:02:00", total: "340", email: " Dee@Example.com", status: "paid" },
      { id: 2, time: "not a time", total: "340.00", email: "x@example.com" },
      { id: 3, time: "2026-12-01 05:02:00", total: "0.00", email: "y@example.com" },
      { id: 4, time: "2026-12-01 05:02:00", total: 95, email: "" },
      { id: 5, time: "2026-12-01T11:02:00+0000", total: 95, email: "iso@example.com" },
    ]);
    expect(orders).toEqual([
      { at: at("2026-12-01T11:02:00Z"), total: 34000, email: "dee@example.com" },
      { at: at("2026-12-01T11:02:00Z"), total: 9500, email: "iso@example.com" },
    ]);
  });

  it("reads Acuity's order times as Chicago time, summer and winter", () => {
    expect(zonedTimeMs("2026-07-01 05:00:00", "America/Chicago")).toBe(at("2026-07-01T10:00:00Z"));
    expect(zonedTimeMs("2026-01-15 05:00:00", "America/Chicago")).toBe(at("2026-01-15T11:00:00Z"));
    expect(zonedTimeMs("2026-07-01 12:00:00", "Europe/Dublin")).toBe(at("2026-07-01T11:00:00Z"));
    expect(Number.isNaN(zonedTimeMs("soon", "America/Chicago"))).toBe(true);
  });

  it("checks the dates", () => {
    expect(parseRevenueParams(new URLSearchParams("from=2026-12-01&to=2026-12-18"))).toEqual({
      range: { from: "2026-12-01", to: "2026-12-18" },
      compareRange: null,
    });
    expect(parseRevenueParams(new URLSearchParams("from=2026-12-01&to=2026-12-18&cfrom=2026-11-01&cto=2026-11-18"))).toEqual({
      range: { from: "2026-12-01", to: "2026-12-18" },
      compareRange: { from: "2026-11-01", to: "2026-11-18" },
    });
    expect(typeof parseRevenueParams(new URLSearchParams("from=2026-12-18&to=2026-12-01"))).toBe("string");
    expect(typeof parseRevenueParams(new URLSearchParams("from=2026-12-01&to=2026-12-18&cfrom=2026-11-01"))).toBe("string");
  });
});

describe("matchOrderEmails", () => {
  it("gives a payment with no email the closest order for the amount taken", () => {
    const payments = [
      pay(null, "2026-12-01T11:00:00Z", 340),
      // Partly refunded since: still matched on what was taken.
      pay(null, "2026-12-01T11:05:00Z", 340, 0, 100),
      pay(null, "2026-12-02T09:00:00Z", 95),
    ];
    const orders = [
      { at: at("2026-12-01T11:05:10Z"), total: 34000, email: "late@example.com" },
      { at: at("2026-12-01T11:01:00Z"), total: 34000, email: "early@example.com" },
      // Same amount but an hour out: not the same purchase.
      { at: at("2026-12-02T10:00:00Z"), total: 9500, email: "far@example.com" },
      // Within the window but a different amount.
      { at: at("2026-12-02T09:00:30Z"), total: 8500, email: "other@example.com" },
    ];
    const { payments: out, matched } = matchOrderEmails(payments, orders);
    expect(out.map((p) => p.email)).toEqual(["early@example.com", "late@example.com", null]);
    expect(matched).toBe(2);
  });

  it("leaves payments that have an email alone, and uses each order once", () => {
    const payments = [pay("ann@example.com", "2026-12-01T11:00:00Z", 340), pay(null, "2026-12-01T11:00:00Z", 340), pay(null, "2026-12-01T11:00:30Z", 340)];
    const orders = [{ at: at("2026-12-01T11:00:00Z"), total: 34000, email: "dee@example.com" }];
    expect(matchOrderEmails(payments, orders).payments.map((p) => p.email)).toEqual(["ann@example.com", "dee@example.com", null]);
  });
});

describe("new and recurring", () => {
  const histories = buildHistories([
    // Started in 2024: back after a break, still not new.
    session(1, "email:old@example.com", "2024-03-05T10:00:00Z"),
    // A free call first doesn't make them a client yet.
    session(2, "email:new@example.com", "2026-11-20T10:00:00Z", { kind: "intro" }),
    session(3, "email:new@example.com", "2026-12-03T10:00:00Z"),
  ]);
  const payments = [
    pay("old@example.com", "2026-12-02T10:00:00Z", 95, 200),
    pay("new@example.com", "2026-12-01T10:00:00Z", 95, 200),
    pay("new@example.com", "2026-12-10T10:00:00Z", 340, 500, 40),
    // Paid in November for a first session on 2 December: started in November.
    pay("bundle@example.com", "2026-11-29T10:00:00Z", 340),
    pay("bundle@example.com", "2026-12-04T10:00:00Z", 95, null),
    pay(null, "2026-12-05T10:00:00Z", 95, 100),
  ];
  const classified = classifyPayments(payments, clientStarts(payments, histories));

  it("counts a client's first month as new and every later month as recurring", () => {
    expect(classified.map((p) => p.group)).toEqual(["recurring", "new", "new", "new", "recurring", "unmatched"]);
  });

  it("adds up net revenue for a range, with taken, refunds and fees", () => {
    expect(totalsForRange(classified, { from: "2026-12-01", to: "2026-12-31" })).toEqual({
      net: 670,
      new: 388,
      recurring: 188,
      unmatched: 94,
      gross: 720,
      refunds: 40,
      fees: 10,
      payments: 5,
      feesMissing: 1,
      newClients: 1,
      returningClients: 2,
    });
  });

  it("counts payments on their Dublin day", () => {
    // 23:30 UTC on 31 July is 00:30 on 1 August in Dublin.
    const late = classifyPayments([pay("x@example.com", "2026-07-31T23:30:00Z", 50)], new Map());
    expect(totalsForRange(late, { from: "2026-08-01", to: "2026-08-01" }).net).toBe(50);
    expect(totalsForRange(late, { from: "2026-07-31", to: "2026-07-31" }).net).toBe(0);
  });
});

describe("Dublin days and targets", () => {
  it("finds midnight in winter and summer", () => {
    expect(dublinStartMs("2026-12-01")).toBe(at("2026-12-01T00:00:00Z"));
    expect(dublinStartMs("2026-07-01")).toBe(at("2026-06-30T23:00:00Z"));
    expect(addMonths("2026-12-01", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-01", -12)).toBe("2025-01-01");
  });

  it("spreads the monthly target over each month's days", () => {
    expect(rangeTarget({ from: "2026-12-01", to: "2026-12-31" }, 60_000).target).toBe(60_000);
    expect(rangeTarget({ from: "2026-11-01", to: "2026-12-31" }, 60_000).target).toBe(120_000);
    // 10 days of February (28) and 10 of March (31).
    expect(rangeTarget({ from: "2026-02-19", to: "2026-03-10" }, 60_000).target).toBe(40_783.41);
    // Noon on the 16th: 15.5 of December's 31 days.
    const byNow = rangeTarget({ from: "2026-12-01", to: "2026-12-31" }, 62_000, at("2026-12-16T12:00:00Z"));
    expect(byNow).toMatchObject({ byNow: 31_000, days: 31, daysGone: 15.5 });
    expect(byNow.monthsGone).toBeCloseTo(0.5, 9);
  });

  it("charts by day, week or month by the length of the dates", () => {
    expect(groupingFor({ from: "2026-12-01", to: "2026-12-31" })).toBe("day");
    expect(groupingFor({ from: "2026-10-01", to: "2026-12-31" })).toBe("week");
    expect(groupingFor({ from: "2026-01-01", to: "2026-12-31" })).toBe("month");
  });
});

describe("periods and buckets", () => {
  const now = at("2026-12-16T12:00:00Z");
  const payments = classifyPayments(
    [
      pay("a@example.com", "2026-10-15T10:00:00Z", 40_000),
      pay("a@example.com", "2026-11-10T10:00:00Z", 25_000),
      pay("a@example.com", "2026-11-20T10:00:00Z", 30_000),
      pay("a@example.com", "2026-12-02T10:00:00Z", 20_000),
      pay("a@example.com", "2026-12-15T10:00:00Z", 10_000),
    ],
    new Map([["a@example.com", "2026-01-01"]])
  );

  it("sets past dates against their whole target, with the monthly pace", () => {
    const november = periodSummary(payments, { from: "2026-11-01", to: "2026-11-30" }, now);
    expect(november).toMatchObject({ target: 60_000, targetByNow: 60_000, days: 30, daysGone: 30 });
    expect(november.totals.net).toBe(55_000);
    // A whole month: its pace is its net.
    expect(november.monthlyPace).toBe(55_000);
  });

  it("sets dates still going against the target so far", () => {
    const december = periodSummary(payments, { from: "2026-12-01", to: "2026-12-16" }, now);
    expect(december.targetByNow).toBe(30_000);
    expect(december.daysGone).toBe(15.5);
    // Half of December gone: the same as the run rate.
    expect(december.monthlyPace).toBe(60_000);
  });

  it("buckets by month with the month still going projected at its pace", () => {
    const buckets = revenueBuckets(payments, { from: "2026-08-15", to: "2026-12-16" }, now);
    expect(buckets.map((b) => [b.start, b.end, b.totals.net, b.complete])).toEqual([
      ["2026-08-15", "2026-08-31", 0, true],
      ["2026-09-01", "2026-09-30", 0, true],
      ["2026-10-01", "2026-10-31", 40_000, true],
      ["2026-11-01", "2026-11-30", 55_000, true],
      ["2026-12-01", "2026-12-16", 30_000, false],
    ]);
    // A cut-short first month has a cut-short target.
    expect(buckets[0]!.target).toBe(32_903.23);
    // December so far is half the month: as much again by its end.
    expect(buckets[4]).toMatchObject({ projected: 30_000, fullTarget: 60_000 });
    expect(buckets[3]!.projected).toBe(0);
  });

  it("buckets a short range by day", () => {
    const buckets = revenueBuckets(payments, { from: "2026-12-14", to: "2026-12-16" }, now);
    expect(buckets.map((b) => [b.start, b.totals.net, b.complete, b.projected])).toEqual([
      ["2026-12-14", 0, true, 0],
      ["2026-12-15", 10_000, true, 0],
      ["2026-12-16", 0, false, 0],
    ]);
    expect(buckets[0]!.target).toBe(1935.48);
  });
});

describe("thisMonth", () => {
  // Noon on 16 December: 15.5 of 31 days gone, half the month.
  const now = at("2026-12-16T12:00:00Z");
  const payments = classifyPayments(
    [
      pay("a@example.com", "2026-12-02T10:00:00Z", 20_000),
      pay("a@example.com", "2026-12-15T10:00:00Z", 10_000),
      // Later today: not taken yet.
      pay("a@example.com", "2026-12-16T15:00:00Z", 5_000),
      pay("b@example.com", "2026-11-10T10:00:00Z", 25_000),
      pay("b@example.com", "2026-11-20T10:00:00Z", 30_000),
      pay("c@example.com", "2025-12-05T10:00:00Z", 12_000),
    ],
    new Map([
      ["a@example.com", "2026-12-02"],
      ["b@example.com", "2025-01-01"],
      ["c@example.com", "2025-01-01"],
    ])
  );
  const month = thisMonth(payments, now);

  it("projects the month at this pace and measures it against the target", () => {
    expect(month.month).toBe("2026-12-01");
    expect(month.share).toBeCloseTo(0.5, 5);
    expect(month.soFar.net).toBe(30_000);
    expect(month.soFar.new).toBe(30_000);
    expect(month.runRate.net).toBe(60_000);
    expect(month.target).toBe(MONTHLY_TARGET);
    expect(month.targetByNow).toBe(30_000);
    expect(month.toGo).toBe(30_000);
    expect(month.daysLeft).toBe(15.5);
    expect(month.neededPerDay).toBe(1935.48);
  });

  it("compares with the same point last month and last year", () => {
    expect(month.lastMonth.month).toBe("2026-11-01");
    expect(month.lastMonth.soFar.net).toBe(25_000);
    expect(month.lastMonth.full.net).toBe(55_000);
    expect(month.lastYear.month).toBe("2025-12-01");
    expect(month.lastYear.soFar.net).toBe(12_000);
  });

  it("needs nothing more once the target is reached", () => {
    const done = thisMonth(payments, now, 25_000);
    expect(done.toGo).toBe(0);
    expect(done.neededPerDay).toBe(0);
  });
});

describe("revenueReport", () => {
  it("matches orders, splits net revenue and compares two periods", () => {
    const now = at("2026-12-16T12:00:00Z");
    const report = revenueReport({
      payments: [
        pay("a@example.com", "2026-12-02T10:00:00Z", 95, 200),
        pay(null, "2026-12-03T10:00:00Z", 340, 500),
        pay(null, "2026-12-04T10:00:00Z", 95, 200),
        pay("a@example.com", "2026-11-02T10:00:00Z", 95, 200),
      ],
      orders: [{ at: at("2026-12-03T10:01:00Z"), total: 34000, email: "a@example.com" }],
      histories: [],
      params: { range: { from: "2026-12-01", to: "2026-12-16" }, compareRange: { from: "2026-11-01", to: "2026-11-16" } },
      now,
    });
    expect(report.period.totals).toMatchObject({ net: 521, new: 0, recurring: 428, unmatched: 93, fees: 9 });
    expect(report.compare!.totals).toMatchObject({ net: 93, new: 93 });
    expect(report.grouping).toBe("day");
    expect(report.buckets).toHaveLength(16);
    expect(report.matching).toEqual({ ordersRead: true, fromOrders: 1, unmatched: 1, payments: 3 });
  });

  it("says when Acuity's orders couldn't be read", () => {
    const report = revenueReport({
      payments: [pay(null, "2026-12-03T10:00:00Z", 340)],
      orders: null,
      histories: [],
      params: { range: { from: "2026-12-01", to: "2026-12-16" }, compareRange: null },
      now: at("2026-12-16T12:00:00Z"),
    });
    expect(report.matching.ordersRead).toBe(false);
    expect(report.compare).toBeNull();
    expect(report.period.totals.unmatched).toBe(340);
  });
});
