// "First 30 days" board (admin-analytics?action=value): how much cash each
// month's new clients paid in their first 30 days, against what it cost to
// win them. If 30-day cash covers the cost of winning a client, growth pays
// for itself; the gap shows how far off that is.
//
//   New client  — as on the Marketing and Customers boards: their first-ever
//                 booking (free call included) was made in the month. Only
//                 clients with an email count (the rest can't be matched to
//                 payments or across bookings).
//   30-day cash — succeeded Stripe payments (less refunds) with the client's
//                 email, from PAYMENT_LEAD_MS before that first booking to
//                 WINDOW_DAYS after it. Hub and website payments, bundles
//                 included. Payments taken outside Stripe aren't counted.
//   Cost        — the month's ad spend plus VAT ÷ new clients, exactly the
//                 Marketing board's "cost per new customer".
//
// Pure functions, tested in value.test.ts.

import { type CustomerHistory, type DateRange, dublinDate, monthStart, periodsInRange } from "./logic.ts";
import { type MarketingDay, REPORTING_CURRENCY, VAT_RATE, ratio } from "./marketing.ts";

export const WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A hub booking's payment is taken just before Acuity records the booking. */
export const PAYMENT_LEAD_MS = 2 * 60 * 60 * 1000;
/** Most months the board shows. */
export const MAX_MONTHS = 24;

export const PAYMENT_KINDS = ["session", "bundle", "assessment", "psychiatry", "other"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
const KIND_SET: ReadonlySet<string> = new Set(PAYMENT_KINDS);

export interface Payment {
  at: number;
  email: string;
  /** Euro cents, refunds taken off. */
  amount: number;
  kind: PaymentKind;
}

/** admin_stripe_payments() rows: [created ms, email, currency, net cents, kind, origin]. EUR only. */
export function parsePaymentRows(raw: unknown): Payment[] {
  if (!Array.isArray(raw)) return [];
  const payments: Payment[] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) continue;
    const [at, email, currency, amount, kind] = row;
    if (typeof at !== "number" || typeof email !== "string" || !email) continue;
    if (typeof currency !== "string" || currency.toUpperCase() !== REPORTING_CURRENCY) continue;
    if (typeof amount !== "number" || !(amount > 0)) continue;
    payments.push({ at, email, amount, kind: typeof kind === "string" && KIND_SET.has(kind) ? (kind as PaymentKind) : "other" });
  }
  return payments;
}

export interface ValueMonth {
  /** First day of the month (YYYY-MM-DD). */
  month: string;
  newClients: number;
  /** Clients with at least one payment in their first 30 days. */
  paying: number;
  /** Clients who bought a bundle in their first 30 days. */
  bundleBuyers: number;
  /** Euros. */
  cash: number;
  cashByKind: Record<PaymentKind, number>;
  /** cash / newClients. */
  cashPerClient: number | null;
  /** Ad spend plus VAT, euros. */
  spendIncVat: number;
  /** spendIncVat / newClients. */
  costPerClient: number | null;
  /** cashPerClient / costPerClient: above 1 means the first month pays for winning the client. */
  payback: number | null;
  /** Some clients' 30 days haven't ended yet, so the cash will still grow. */
  incomplete: boolean;
}

export interface ValueReport {
  range: DateRange;
  months: ValueMonth[];
  totals: Omit<ValueMonth, "month">;
  windowDays: number;
}

const euros = (cents: number) => Math.round(cents) / 100;
const round2 = (n: number) => Math.round(n * 100) / 100;
const emptyKinds = (): Record<PaymentKind, number> =>
  Object.fromEntries(PAYMENT_KINDS.map((k) => [k, 0])) as Record<PaymentKind, number>;

interface Tally {
  newClients: number;
  paying: number;
  bundleBuyers: number;
  cents: number;
  kinds: Record<PaymentKind, number>;
  spend: number;
  incomplete: boolean;
}
const emptyTally = (): Tally => ({ newClients: 0, paying: 0, bundleBuyers: 0, cents: 0, kinds: emptyKinds(), spend: 0, incomplete: false });

function finish(t: Tally): Omit<ValueMonth, "month"> {
  const spendIncVat = t.spend * (1 + VAT_RATE);
  const cashPerClient = ratio(euros(t.cents), t.newClients);
  const costPerClient = ratio(spendIncVat, t.newClients);
  return {
    newClients: t.newClients,
    paying: t.paying,
    bundleBuyers: t.bundleBuyers,
    cash: euros(t.cents),
    cashByKind: Object.fromEntries(PAYMENT_KINDS.map((k) => [k, euros(t.kinds[k])])) as Record<PaymentKind, number>,
    cashPerClient: cashPerClient === null ? null : round2(cashPerClient),
    spendIncVat: round2(spendIncVat),
    costPerClient: costPerClient === null ? null : round2(costPerClient),
    payback: cashPerClient !== null && costPerClient ? round2(cashPerClient / costPerClient) : null,
    incomplete: t.incomplete,
  };
}

/** The client's email from a verified customer key, or null. */
const emailOf = (key: string) => (key.startsWith("email:") ? key.slice("email:".length) : null);

export function valueReport(input: {
  histories: CustomerHistory[];
  payments: Payment[];
  days: MarketingDay[];
  range: DateRange;
  now: number;
}): ValueReport {
  const { histories, payments, days, range, now } = input;
  const months = periodsInRange(range, "month");
  const tallies = new Map(months.map((p) => [p.key, emptyTally()]));

  const byEmail = new Map<string, Payment[]>();
  for (const p of payments) {
    const list = byEmail.get(p.email);
    if (list) list.push(p);
    else byEmail.set(p.email, [p]);
  }

  for (const history of histories) {
    const email = emailOf(history.key);
    if (!email) continue;
    const first = history.sessions[0];
    if (!first) continue;
    // First booking made, or the session itself when the booking time is unknown.
    const start = first.createdAt ?? first.at;
    const date = dublinDate(start);
    if (date < range.from || date > range.to) continue;
    const tally = tallies.get(monthStart(date));
    if (!tally) continue;

    tally.newClients++;
    const end = start + WINDOW_DAYS * DAY_MS;
    if (end > now) tally.incomplete = true;
    let paid = 0;
    let bundle = false;
    for (const p of byEmail.get(email) ?? []) {
      if (p.at < start - PAYMENT_LEAD_MS || p.at >= end) continue;
      paid += p.amount;
      tally.kinds[p.kind] += p.amount;
      if (p.kind === "bundle") bundle = true;
    }
    tally.cents += paid;
    if (paid > 0) tally.paying++;
    if (bundle) tally.bundleBuyers++;
  }

  for (const day of days) {
    if (day.currency !== REPORTING_CURRENCY || day.day < range.from || day.day > range.to) continue;
    const tally = tallies.get(monthStart(day.day));
    if (tally) tally.spend += day.spend;
  }

  const total = emptyTally();
  for (const t of tallies.values()) {
    total.newClients += t.newClients;
    total.paying += t.paying;
    total.bundleBuyers += t.bundleBuyers;
    total.cents += t.cents;
    total.spend += t.spend;
    total.incomplete ||= t.incomplete;
    for (const k of PAYMENT_KINDS) total.kinds[k] += t.kinds[k];
  }

  return {
    range,
    months: months.map((p) => ({ month: p.key, ...finish(tallies.get(p.key)!) })),
    totals: finish(total),
    windowDays: WINDOW_DAYS,
  };
}

/** ?from&to (whole months, at most MAX_MONTHS). */
export function parseValueParams(search: URLSearchParams): { range: DateRange } | string {
  const from = search.get("from");
  const to = search.get("to");
  const isDate = (v: string | null): v is string => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from: monthStart(from), to };
  if (periodsInRange(range, "month").length > MAX_MONTHS) return `At most ${MAX_MONTHS} months`;
  return { range };
}
