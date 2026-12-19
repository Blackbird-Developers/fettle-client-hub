// Revenue page (admin-analytics?action=revenue): Fettle's net revenue for any
// dates, split between new and existing clients, against the monthly target,
// with this month tracked live against it.
//
//   Net revenue:  succeeded Stripe payments less refunds and Stripe's fees,
//                 counted on the Dublin day the payment was taken. Website,
//                 hub and Acuity checkout payments all go through Stripe.
//                 Insurer-billed sessions and anything paid outside Stripe
//                 aren't in it. A payment whose fee the Stripe copy hasn't
//                 read yet counts without one (feesMissing says how many).
//   Client:       the payment's email. Acuity's own checkout (mostly bundles)
//                 gives Stripe no email, so such a payment takes the email of
//                 the Acuity order for the same amount made within
//                 ORDER_MATCH_MS of it (checked on Jun 2025 to Nov 2026:
//                 458 of 586 such payments matched, most 3 seconds
//                 apart). Payments still without one are "Not matched to
//                 a client": in the total, in neither split.
//   New client:   revenue from a client in the calendar month they started:
//   revenue       the month of their first Stripe payment or first therapy or
//                 assessment session, whichever came first (any year, so a
//                 client back after a break is not new). Every later month's
//                 payments are recurring revenue.
//   Target:       MONTHLY_TARGET euros of net revenue a month, spread evenly
//                 over each month's days, so any dates have a target.
//   Run rate:     this month so far ÷ the share of the month gone (Dublin
//                 time): where the month ends if it carries on at that pace.
//   Monthly pace: net revenue ÷ the days of the dates gone × an average
//                 month, to set any dates against the monthly target.
//
// Pure functions, tested in revenue.test.ts.

import { type CustomerHistory, type DateRange, MAX_RANGE_DAYS, daysInRange, dublinDate, isDate, monthStart, weekStart } from "./logic.ts";
import { REPORTING_CURRENCY } from "./marketing.ts";

/** Fettle's target a month, euros of net revenue (after refunds and Stripe fees; Art, 18 Dec 2026). */
export const MONTHLY_TARGET = 60_000;
/** An Acuity order and its Stripe payment are made within this of each other. */
export const ORDER_MATCH_MS = 5 * 60 * 1000;
/**
 * Acuity gives order times as "2026-11-14 12:26:15" with no zone, in
 * Chicago time (measured: read as Dublin or UTC time, almost no order lines
 * up with its Stripe payment; as Chicago time, they're seconds apart).
 */
export const ACUITY_ORDER_TIME_ZONE = "America/Chicago";
/** Ranges up to this many days are charted by day, then by week up to WEEKLY_MAX_DAYS, then by month. */
export const DAILY_MAX_DAYS = 35;
export const WEEKLY_MAX_DAYS = 120;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const REVENUE_GROUPS = ["new", "recurring", "unmatched"] as const;
export type RevenueGroup = (typeof REVENUE_GROUPS)[number];

export interface RevenuePayment {
  at: number;
  /** Normalised email, or null when Stripe has none. */
  email: string | null;
  /** Euro cents taken. */
  gross: number;
  /** Euro cents refunded. */
  refunded: number;
  /** Stripe's fee in cents; null until the Stripe copy has read it. */
  fee: number | null;
}

/** Cents kept: taken, less refunds and the fee. Stripe keeps its fee on a refunded payment. */
export const netCents = (p: RevenuePayment) => p.gross - p.refunded - (p.fee ?? 0);

const cents = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(Math.round(value), 0) : null;

/** admin_stripe_revenue() rows: [created ms, email, currency, received, refunded, fee] (cents). EUR only, email optional. */
export function parseRevenuePayments(raw: unknown): RevenuePayment[] {
  if (!Array.isArray(raw)) return [];
  const payments: RevenuePayment[] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) continue;
    const [at, email, currency, received, refunded, fee] = row;
    if (typeof at !== "number" || !Number.isFinite(at)) continue;
    if (typeof currency !== "string" || currency.toUpperCase() !== REPORTING_CURRENCY) continue;
    const gross = cents(received);
    if (!gross) continue;
    const tidy = typeof email === "string" ? email.trim().toLowerCase() : "";
    payments.push({ at, email: tidy || null, gross, refunded: Math.min(cents(refunded) ?? 0, gross), fee: cents(fee) });
  }
  return payments;
}

export interface AcuityOrder {
  at: number;
  /** Euro cents. */
  total: number;
  email: string;
}

/** The instant of a wall-clock time ("2026-11-14 12:26:15") in a time zone. */
export function zonedTimeMs(local: string, timeZone: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!m) return NaN;
  const [y, mo, d, h, mi, sec] = m.slice(1).map((v) => Number(v ?? 0));
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, sec);
  const offset = (at: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(at)
        .map((p) => [p.type, p.value])
    );
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - at;
  };
  const guess = asUtc - offset(asUtc);
  return asUtc - offset(guess);
}

/** An Acuity order time: Chicago wall-clock time, or a full ISO time if Acuity ever sends one. */
export function acuityOrderMs(time: string): number {
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(time.trim())) return Date.parse(time);
  return zonedTimeMs(time, ACUITY_ORDER_TIME_ZONE);
}

/** Acuity /orders rows (time, total, email): the ones that can be matched. */
export function parseAcuityOrders(raw: unknown): AcuityOrder[] {
  if (!Array.isArray(raw)) return [];
  const orders: AcuityOrder[] = [];
  for (const row of raw) {
    const o = row as { time?: unknown; total?: unknown; email?: unknown } | null;
    const at = typeof o?.time === "string" ? acuityOrderMs(o.time) : NaN;
    const total = Math.round(parseFloat(String(o?.total ?? "")) * 100);
    const email = typeof o?.email === "string" ? o.email.trim().toLowerCase() : "";
    if (!Number.isFinite(at) || !(total > 0) || !email.includes("@")) continue;
    orders.push({ at, total, email });
  }
  return orders;
}

/**
 * Gives payments with no email the email of the Acuity order for the amount
 * taken made closest in time (within ORDER_MATCH_MS). Each order is used once.
 */
export function matchOrderEmails(
  payments: RevenuePayment[],
  orders: AcuityOrder[]
): { payments: RevenuePayment[]; matched: number } {
  const byTotal = new Map<number, { order: AcuityOrder; used: boolean }[]>();
  for (const order of orders) {
    const list = byTotal.get(order.total) ?? [];
    list.push({ order, used: false });
    byTotal.set(order.total, list);
  }
  let matched = 0;
  const out = payments.map((p) => {
    if (p.email) return p;
    let best: { order: AcuityOrder; used: boolean } | null = null;
    for (const candidate of byTotal.get(p.gross) ?? []) {
      if (candidate.used) continue;
      const gap = Math.abs(candidate.order.at - p.at);
      if (gap > ORDER_MATCH_MS) continue;
      if (!best || gap < Math.abs(best.order.at - p.at)) best = candidate;
    }
    if (!best) return p;
    best.used = true;
    matched++;
    return { ...p, email: best.order.email };
  });
  return { payments: out, matched };
}

/** Each client's first day (Dublin): first Stripe payment or first therapy or assessment session. */
export function clientStarts(payments: RevenuePayment[], histories: CustomerHistory[]): Map<string, string> {
  const starts = new Map<string, string>();
  const note = (email: string, day: string) => {
    const current = starts.get(email);
    if (!current || day < current) starts.set(email, day);
  };
  for (const p of payments) if (p.email) note(p.email, dublinDate(p.at));
  for (const history of histories) {
    if (!history.key.startsWith("email:")) continue;
    const first = history.sessions.find((s) => s.kind === "therapy" || s.kind === "assessment");
    if (first) note(history.key.slice("email:".length), first.date);
  }
  return starts;
}

export interface Classified extends RevenuePayment {
  group: RevenueGroup;
  /** Set when the email came from an Acuity order. */
  fromOrder?: boolean;
}

/** New when paid in the month the client started; recurring after; unmatched without an email. */
export function classifyPayments(payments: RevenuePayment[], starts: Map<string, string>): Classified[] {
  return payments.map((p) => {
    if (!p.email) return { ...p, group: "unmatched" };
    const start = starts.get(p.email) ?? dublinDate(p.at);
    return { ...p, group: monthStart(start) === monthStart(dublinDate(p.at)) ? "new" : "recurring" };
  });
}

export interface RevenueTotals {
  /** Net revenue, euros: taken less refunds and fees. */
  net: number;
  new: number;
  recurring: number;
  unmatched: number;
  /** Euros taken, before refunds and fees. */
  gross: number;
  refunds: number;
  fees: number;
  payments: number;
  /** Payments whose Stripe fee isn't known yet (counted without one). */
  feesMissing: number;
  /** Clients with new-client revenue. */
  newClients: number;
  /** Clients with recurring revenue. */
  returningClients: number;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Totals of the payments taken from `fromMs` up to (not including) `toMs`. */
export function totalsBetween(payments: Classified[], fromMs: number, toMs: number): RevenueTotals {
  const net: Record<RevenueGroup, number> = { new: 0, recurring: 0, unmatched: 0 };
  let gross = 0;
  let refunds = 0;
  let fees = 0;
  let count = 0;
  let feesMissing = 0;
  const newClients = new Set<string>();
  const returning = new Set<string>();
  for (const p of payments) {
    if (p.at < fromMs || p.at >= toMs) continue;
    net[p.group] += netCents(p);
    gross += p.gross;
    refunds += p.refunded;
    fees += p.fee ?? 0;
    count++;
    if (p.fee === null) feesMissing++;
    if (p.group === "new" && p.email) newClients.add(p.email);
    if (p.group === "recurring" && p.email) returning.add(p.email);
  }
  return {
    net: round2((net.new + net.recurring + net.unmatched) / 100),
    new: round2(net.new / 100),
    recurring: round2(net.recurring / 100),
    unmatched: round2(net.unmatched / 100),
    gross: round2(gross / 100),
    refunds: round2(refunds / 100),
    fees: round2(fees / 100),
    payments: count,
    feesMissing,
    newClients: newClients.size,
    returningClients: returning.size,
  };
}

// ---------------------------------------------------------------------------
// Dublin dates
// ---------------------------------------------------------------------------

/** The instant a Dublin day starts. Dublin is UTC or UTC+1, so midnight there is at UTC midnight or an hour before. */
export function dublinStartMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const utc = Date.UTC(y, m - 1, d);
  return dublinDate(utc - HOUR_MS) === date ? utc - HOUR_MS : utc;
}

/** The day `days` after (or before) `date`. */
export function shiftDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** First day of the month `months` after (or before) `month`'s. */
export function addMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 10);
}

function daysInMonth(date: string): number {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Payments taken on the Dublin days `from` to `to`, both included. */
export function totalsForRange(payments: Classified[], range: DateRange): RevenueTotals {
  return totalsBetween(payments, dublinStartMs(range.from), dublinStartMs(shiftDays(range.to, 1)));
}

/**
 * The target for the days of `range` (each day a share of its month's
 * target) and how many of those days have gone by `now`, with today counted
 * by the share of it gone. Without `now`, every day counts in full.
 */
export function rangeTarget(
  range: DateRange,
  target: number,
  now?: number
): { target: number; byNow: number; days: number; daysGone: number; monthsGone: number } {
  let full = 0;
  let byNow = 0;
  let daysGone = 0;
  // Each day is 1/(days in its month) of a month: 18 of December's 31 days
  // is 0.58 of a month, the whole of November is 1.
  let monthsGone = 0;
  for (let day = range.from; day <= range.to; day = shiftDays(day, 1)) {
    const share = 1 / daysInMonth(day);
    const start = dublinStartMs(day);
    const end = dublinStartMs(shiftDays(day, 1));
    const gone = now === undefined ? 1 : Math.min(Math.max((now - start) / (end - start), 0), 1);
    full += share;
    monthsGone += share * gone;
    daysGone += gone;
  }
  byNow = target * monthsGone;
  return { target: round2(target * full), byNow: round2(byNow), days: daysInRange(range), daysGone, monthsGone };
}

// ---------------------------------------------------------------------------
// The picked dates
// ---------------------------------------------------------------------------

export interface PeriodSummary {
  range: DateRange;
  totals: RevenueTotals;
  /** The target for these dates, euros. */
  target: number;
  /** The target up to now (the whole target for dates already past). */
  targetByNow: number;
  days: number;
  /** Days of the dates gone by now, today counted in part. */
  daysGone: number;
  /**
   * Net revenue a month at this pace: net divided by the months gone (each
   * day a share of its own month), so for dates in this month it is the run
   * rate, and for a whole month that month's net. Null before the dates start.
   */
  monthlyPace: number | null;
}

export function periodSummary(payments: Classified[], range: DateRange, now: number, target = MONTHLY_TARGET): PeriodSummary {
  const totals = totalsForRange(payments, range);
  const t = rangeTarget(range, target, now);
  return {
    range,
    totals,
    target: t.target,
    targetByNow: t.byNow,
    days: t.days,
    daysGone: round2(t.daysGone),
    monthlyPace: t.monthsGone > 0 ? round2(totals.net / t.monthsGone) : null,
  };
}

export type Grouping = "day" | "week" | "month";

export function groupingFor(range: DateRange): Grouping {
  const days = daysInRange(range);
  return days <= DAILY_MAX_DAYS ? "day" : days <= WEEKLY_MAX_DAYS ? "week" : "month";
}

export interface RevenueBucket {
  /** First and last day shown (cut to the picked dates). */
  start: string;
  end: string;
  totals: RevenueTotals;
  /** The target for the days shown. */
  target: number;
  /** False while the bucket's days aren't over. */
  complete: boolean;
  /**
   * For the week or month still going, when the bucket starts on its first
   * day: what it adds by its end at this pace, euros. 0 otherwise.
   */
  projected: number;
  /** That week or month's whole target, for setting the projection against. */
  fullTarget: number;
}

function naturalPeriod(day: string, grouping: Grouping): { start: string; end: string } {
  if (grouping === "day") return { start: day, end: day };
  if (grouping === "week") {
    const start = weekStart(day);
    return { start, end: shiftDays(start, 6) };
  }
  const start = monthStart(day);
  return { start, end: shiftDays(addMonths(start, 1), -1) };
}

/** The picked dates by day, week or month. */
export function revenueBuckets(payments: Classified[], range: DateRange, now: number, target = MONTHLY_TARGET): RevenueBucket[] {
  const grouping = groupingFor(range);
  const buckets: RevenueBucket[] = [];
  for (let day = range.from; day <= range.to; ) {
    const natural = naturalPeriod(day, grouping);
    const start = day;
    const end = natural.end < range.to ? natural.end : range.to;
    const totals = totalsForRange(payments, { from: start, to: end });
    const endMs = dublinStartMs(shiftDays(end, 1));
    const complete = endMs <= now;
    const fullTarget = rangeTarget({ from: natural.start, to: natural.end }, target).target;
    let projected = 0;
    if (!complete && grouping !== "day" && start === natural.start) {
      const naturalStart = dublinStartMs(natural.start);
      const naturalEnd = dublinStartMs(shiftDays(natural.end, 1));
      const share = (now - naturalStart) / (naturalEnd - naturalStart);
      if (share > 0 && share < 1) projected = Math.max(round2(totals.net / share - totals.net), 0);
    }
    buckets.push({ start, end, totals, target: rangeTarget({ from: start, to: end }, target).target, complete, projected, fullTarget });
    day = shiftDays(end, 1);
  }
  return buckets;
}

// ---------------------------------------------------------------------------
// This month, live
// ---------------------------------------------------------------------------

export interface SamePoint {
  /** First day of that month. */
  month: string;
  /** Up to the same day and time as now. */
  soFar: RevenueTotals;
  /** The whole month. */
  full: RevenueTotals;
}

export interface ThisMonth {
  /** First day of the month. */
  month: string;
  /** Today, Dublin. */
  today: string;
  daysInMonth: number;
  /** Share of the month gone, 0–1. */
  share: number;
  /** Days (and part of today) still to go. */
  daysLeft: number;
  soFar: RevenueTotals;
  /** Where the month ends at this pace, euros net. */
  runRate: { net: number; new: number; recurring: number; unmatched: number };
  target: number;
  /** What the target needs by now at an even pace. */
  targetByNow: number;
  /** Still needed to reach the target (0 once reached). */
  toGo: number;
  /** Euros a day needed for the rest of the month (0 once reached). */
  neededPerDay: number;
  lastMonth: SamePoint;
  lastYear: SamePoint;
}

function samePoint(payments: Classified[], month: string, offsetMs: number): SamePoint {
  const start = dublinStartMs(month);
  const end = dublinStartMs(addMonths(month, 1));
  return {
    month,
    soFar: totalsBetween(payments, start, Math.min(start + offsetMs, end)),
    full: totalsBetween(payments, start, end),
  };
}

export function thisMonth(payments: Classified[], now: number, target = MONTHLY_TARGET): ThisMonth {
  const today = dublinDate(now);
  const month = monthStart(today);
  const start = dublinStartMs(month);
  const end = dublinStartMs(addMonths(month, 1));
  const share = Math.min(Math.max((now - start) / (end - start), 0), 1);
  const soFar = totalsBetween(payments, start, now + 1);
  const pace = (n: number) => (share > 0 ? round2(n / share) : 0);
  const toGo = round2(Math.max(target - soFar.net, 0));
  const daysLeft = Math.max((end - now) / DAY_MS, 0);
  const offset = now - start;
  return {
    month,
    today,
    daysInMonth: Math.round((end - start) / DAY_MS),
    share,
    daysLeft: round2(daysLeft),
    soFar,
    runRate: { net: pace(soFar.net), new: pace(soFar.new), recurring: pace(soFar.recurring), unmatched: pace(soFar.unmatched) },
    target,
    targetByNow: round2(target * share),
    toGo,
    neededPerDay: toGo > 0 && daysLeft > 0 ? round2(toGo / daysLeft) : 0,
    lastMonth: samePoint(payments, addMonths(month, -1), offset),
    lastYear: samePoint(payments, addMonths(month, -12), offset),
  };
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export interface RevenueParams {
  range: DateRange;
  compareRange: DateRange | null;
}

/** from / to, and cfrom / cto for a comparison. Returns an error message when invalid. */
export function parseRevenueParams(search: URLSearchParams): RevenueParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > MAX_RANGE_DAYS) return "The date range can be at most three years";
  const cfrom = search.get("cfrom");
  const cto = search.get("cto");
  if (cfrom === null && cto === null) return { range, compareRange: null };
  if (!isDate(cfrom) || !isDate(cto) || cfrom > cto) return "cfrom and cto must be dates, cfrom first";
  const compareRange = { from: cfrom, to: cto };
  if (daysInRange(compareRange) > MAX_RANGE_DAYS) return "The comparison period can be at most three years";
  return { range, compareRange };
}

export interface RevenueReport {
  /** The monthly target, euros net. */
  target: number;
  period: PeriodSummary;
  compare: PeriodSummary | null;
  grouping: Grouping;
  buckets: RevenueBucket[];
  thisMonth: ThisMonth;
  /** How the picked dates' payments were matched to clients. */
  matching: {
    /** False when Acuity's orders couldn't be read: more is "not matched". */
    ordersRead: boolean;
    /** Payments given an email from their Acuity order. */
    fromOrders: number;
    /** Payments still not matched to a client. */
    unmatched: number;
    payments: number;
  };
}

export function revenueReport(input: {
  payments: RevenuePayment[];
  orders: AcuityOrder[] | null;
  histories: CustomerHistory[];
  params: RevenueParams;
  now: number;
  target?: number;
}): RevenueReport {
  const target = input.target ?? MONTHLY_TARGET;
  const { payments: withOrders } = matchOrderEmails(input.payments, input.orders ?? []);
  const classified = classifyPayments(withOrders, clientStarts(withOrders, input.histories)).map((p, i) =>
    p.email && !input.payments[i]!.email ? { ...p, fromOrder: true } : p
  );
  const { range, compareRange } = input.params;
  const startMs = dublinStartMs(range.from);
  const endMs = dublinStartMs(shiftDays(range.to, 1));
  const inRange = classified.filter((p) => p.at >= startMs && p.at < endMs);
  return {
    target,
    period: periodSummary(classified, range, input.now, target),
    compare: compareRange ? periodSummary(classified, compareRange, input.now, target) : null,
    grouping: groupingFor(range),
    buckets: revenueBuckets(classified, range, input.now, target),
    thisMonth: thisMonth(classified, input.now, target),
    matching: {
      ordersRead: input.orders !== null,
      fromOrders: inRange.filter((p) => p.fromOrder).length,
      unmatched: inRange.filter((p) => p.group === "unmatched").length,
      payments: inRange.length,
    },
  };
}
