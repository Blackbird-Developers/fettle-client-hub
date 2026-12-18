// Revenue page (admin-analytics?action=revenue): the cash Fettle takes, split
// between new and existing clients, this month so far against the monthly
// target, month by month, and any period against another.
//
//   Revenue:      succeeded Stripe payments less refunds (Stripe's "net
//                 volume"), counted on the Dublin day they were taken.
//                 Website, hub and Acuity checkout payments all go through
//                 Stripe. Insurer-billed sessions and anything paid outside
//                 Stripe aren't in it.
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
//   Run rate:     this month so far ÷ the share of the month gone (Dublin
//                 time): where the month ends if it carries on at that pace.
//   Target:       MONTHLY_TARGET euros of revenue a month.
//
// Pure functions, tested in revenue.test.ts.

import { type CustomerHistory, type DateRange, MAX_RANGE_DAYS, daysInRange, dublinDate, isDate, monthStart } from "./logic.ts";
import { REPORTING_CURRENCY } from "./marketing.ts";

/** Fettle's revenue target a month, euros net (Art, 18 Dec 2026). */
export const MONTHLY_TARGET = 60_000;
/** An Acuity order and its Stripe payment are made within this of each other. */
export const ORDER_MATCH_MS = 5 * 60 * 1000;
/**
 * Acuity gives order times as "2026-11-14 12:26:15" with no zone, in
 * Chicago time (measured: read as Dublin or UTC time, almost no order lines
 * up with its Stripe payment; as Chicago time, they're seconds apart).
 */
export const ACUITY_ORDER_TIME_ZONE = "America/Chicago";
/** Months in the month-by-month chart, this one included. */
export const TREND_MONTHS = 13;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const REVENUE_GROUPS = ["new", "recurring", "unmatched"] as const;
export type RevenueGroup = (typeof REVENUE_GROUPS)[number];

export interface RevenuePayment {
  at: number;
  /** Normalised email, or null when Stripe has none. */
  email: string | null;
  /** Euro cents, refunds taken off. */
  amount: number;
}

/** admin_stripe_payments() rows: [created ms, email, currency, net cents, kind, origin]. EUR only, email optional. */
export function parseRevenuePayments(raw: unknown): RevenuePayment[] {
  if (!Array.isArray(raw)) return [];
  const payments: RevenuePayment[] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) continue;
    const [at, email, currency, amount] = row;
    if (typeof at !== "number" || !Number.isFinite(at)) continue;
    if (typeof currency !== "string" || currency.toUpperCase() !== REPORTING_CURRENCY) continue;
    if (typeof amount !== "number" || !(amount > 0)) continue;
    const tidy = typeof email === "string" ? email.trim().toLowerCase() : "";
    payments.push({ at, email: tidy || null, amount: Math.round(amount) });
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
 * Gives payments with no email the email of the Acuity order for the same
 * amount made closest in time (within ORDER_MATCH_MS). Each order is used once.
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
    for (const candidate of byTotal.get(p.amount) ?? []) {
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

export interface Classified {
  at: number;
  email: string | null;
  amount: number;
  group: RevenueGroup;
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
  /** Euros. */
  total: number;
  new: number;
  recurring: number;
  unmatched: number;
  payments: number;
  /** Clients with new-client revenue. */
  newClients: number;
  /** Clients with recurring revenue. */
  returningClients: number;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Totals of the payments taken from `fromMs` up to (not including) `toMs`. */
export function totalsBetween(payments: Classified[], fromMs: number, toMs: number): RevenueTotals {
  const cents: Record<RevenueGroup, number> = { new: 0, recurring: 0, unmatched: 0 };
  const newClients = new Set<string>();
  const returning = new Set<string>();
  let count = 0;
  for (const p of payments) {
    if (p.at < fromMs || p.at >= toMs) continue;
    cents[p.group] += p.amount;
    count++;
    if (p.group === "new" && p.email) newClients.add(p.email);
    if (p.group === "recurring" && p.email) returning.add(p.email);
  }
  return {
    total: round2((cents.new + cents.recurring + cents.unmatched) / 100),
    new: round2(cents.new / 100),
    recurring: round2(cents.recurring / 100),
    unmatched: round2(cents.unmatched / 100),
    payments: count,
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

/** First day of the month `months` after (or before) `month`'s. */
export function addMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 10);
}

function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Payments taken on the Dublin days `from` to `to`, both included. */
export function totalsForRange(payments: Classified[], range: DateRange): RevenueTotals {
  return totalsBetween(payments, dublinStartMs(range.from), dublinStartMs(nextDay(range.to)));
}

// ---------------------------------------------------------------------------
// This month, month by month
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
  /** Where the month ends at this pace, euros. */
  runRate: { total: number; new: number; recurring: number; unmatched: number };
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
  const toGo = round2(Math.max(target - soFar.total, 0));
  const daysLeft = Math.max((end - now) / DAY_MS, 0);
  const offset = now - start;
  return {
    month,
    today,
    daysInMonth: Math.round((end - start) / DAY_MS),
    share,
    daysLeft: round2(daysLeft),
    soFar,
    runRate: { total: pace(soFar.total), new: pace(soFar.new), recurring: pace(soFar.recurring), unmatched: pace(soFar.unmatched) },
    target,
    targetByNow: round2(target * share),
    toGo,
    neededPerDay: toGo > 0 && daysLeft > 0 ? round2(toGo / daysLeft) : 0,
    lastMonth: samePoint(payments, addMonths(month, -1), offset),
    lastYear: samePoint(payments, addMonths(month, -12), offset),
  };
}

export interface RevenueMonth {
  /** First day of the month. */
  month: string;
  totals: RevenueTotals;
  /** False for this month (still going). */
  complete: boolean;
}

/** The last `count` months, this one (so far) last. */
export function monthlyRevenue(payments: Classified[], now: number, count = TREND_MONTHS): RevenueMonth[] {
  const current = monthStart(dublinDate(now));
  const months: RevenueMonth[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const month = addMonths(current, -i);
    const start = dublinStartMs(month);
    const end = i === 0 ? now + 1 : dublinStartMs(addMonths(month, 1));
    months.push({ month, totals: totalsBetween(payments, start, end), complete: i > 0 });
  }
  return months;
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
  target: number;
  thisMonth: ThisMonth;
  months: RevenueMonth[];
  range: DateRange;
  totals: RevenueTotals;
  compareRange: DateRange | null;
  compareTotals: RevenueTotals | null;
  /** How payments were matched to clients, over the months in the chart. */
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
  const { payments: withOrders } = matchOrderEmails(input.payments, input.orders ?? []);
  const classified = classifyPayments(withOrders, clientStarts(withOrders, input.histories));
  const months = monthlyRevenue(classified, input.now);
  const windowStart = dublinStartMs(months[0]!.month);
  const inWindow = (at: number) => at >= windowStart && at <= input.now;
  const matchedInWindow = withOrders.filter((p, i) => inWindow(p.at) && p.email && !input.payments[i]!.email).length;
  return {
    target: input.target ?? MONTHLY_TARGET,
    thisMonth: thisMonth(classified, input.now, input.target),
    months,
    range: input.params.range,
    totals: totalsForRange(classified, input.params.range),
    compareRange: input.params.compareRange,
    compareTotals: input.params.compareRange ? totalsForRange(classified, input.params.compareRange) : null,
    matching: {
      ordersRead: input.orders !== null,
      fromOrders: matchedInWindow,
      unmatched: classified.filter((p) => inWindow(p.at) && p.group === "unmatched").length,
      payments: classified.filter((p) => inWindow(p.at)).length,
    },
  };
}
