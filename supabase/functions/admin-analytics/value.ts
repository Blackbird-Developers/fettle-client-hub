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
//   Therapist   — what Fettle pays the therapist for each therapy or
//   pay           assessment session the client had in those 30 days: the
//                 standard rates (STANDARD_RATES, by the client's session
//                 number with that therapist), or a therapist's own flat rate
//                 where one is set on the Therapist pay page. Cash less this
//                 is gross profit.
//   Cost        — the month's ad spend plus VAT ÷ new clients, exactly the
//                 Marketing board's "cost per new customer".
//   Payback     — gross profit per client ÷ cost per client: 1× or more means
//                 the first month pays for winning the client, 2× or more
//                 that it pays for winning two.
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
/**
 * Fettle's standard therapist rates (from December 2026): what a therapist
 * is paid for a client's 1st–3rd session with them, 4th–7th, and 8th on.
 * `to` null = and every session after.
 */
export const STANDARD_RATES: { from: number; to: number | null; pay: number }[] = [
  { from: 1, to: 3, pay: 40 },
  { from: 4, to: 7, pay: 42 },
  { from: 8, to: null, pay: 45 },
];

/** Standard pay for a client's nth session with a therapist. */
export function standardPay(sessionNumber: number): number {
  const tier = STANDARD_RATES.find((t) => sessionNumber >= t.from && (t.to === null || sessionNumber <= t.to));
  return (tier ?? STANDARD_RATES[STANDARD_RATES.length - 1]!).pay;
}

/** therapist_pay rows → calendar id → euros per session. */
export function parsePayRows(raw: unknown): Map<number, number> {
  const pay = new Map<number, number>();
  if (!Array.isArray(raw)) return pay;
  for (const row of raw) {
    const id = Number((row as { calendar_id?: unknown })?.calendar_id);
    const amount = Number((row as { pay_per_session?: unknown })?.pay_per_session);
    if (Number.isInteger(id) && Number.isFinite(amount) && amount >= 0) pay.set(id, amount);
  }
  return pay;
}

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
  /** Sessions the new clients had in their first 30 days (therapy and assessments). */
  sessions: number;
  /** What Fettle paid therapists for those sessions, euros. */
  therapistPay: number;
  /** cash - therapistPay. */
  grossProfit: number;
  /** grossProfit / newClients. */
  grossProfitPerClient: number | null;
  /** Ad spend plus VAT, euros. */
  spendIncVat: number;
  /** spendIncVat / newClients. */
  costPerClient: number | null;
  /** grossProfitPerClient / costPerClient: 1 or more means the first month pays for winning the client. */
  payback: number | null;
  /** cashPerClient / costPerClient, before therapist pay. */
  cashPayback: number | null;
  /** Some clients' 30 days haven't ended yet, so the cash will still grow. */
  incomplete: boolean;
}

export interface ValueReport {
  range: DateRange;
  months: ValueMonth[];
  totals: Omit<ValueMonth, "month">;
  windowDays: number;
  standardRates: typeof STANDARD_RATES;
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
  sessions: number;
  payCents: number;
  kinds: Record<PaymentKind, number>;
  spend: number;
  incomplete: boolean;
}
const emptyTally = (): Tally => ({ newClients: 0, paying: 0, bundleBuyers: 0, cents: 0, sessions: 0, payCents: 0, kinds: emptyKinds(), spend: 0, incomplete: false });

function finish(t: Tally): Omit<ValueMonth, "month"> {
  const spendIncVat = t.spend * (1 + VAT_RATE);
  const cashPerClient = ratio(euros(t.cents), t.newClients);
  const grossProfitPerClient = ratio(euros(t.cents - t.payCents), t.newClients);
  const costPerClient = ratio(spendIncVat, t.newClients);
  return {
    newClients: t.newClients,
    paying: t.paying,
    bundleBuyers: t.bundleBuyers,
    cash: euros(t.cents),
    cashByKind: Object.fromEntries(PAYMENT_KINDS.map((k) => [k, euros(t.kinds[k])])) as Record<PaymentKind, number>,
    cashPerClient: cashPerClient === null ? null : round2(cashPerClient),
    sessions: t.sessions,
    therapistPay: euros(t.payCents),
    grossProfit: euros(t.cents - t.payCents),
    grossProfitPerClient: grossProfitPerClient === null ? null : round2(grossProfitPerClient),
    spendIncVat: round2(spendIncVat),
    costPerClient: costPerClient === null ? null : round2(costPerClient),
    payback: grossProfitPerClient !== null && costPerClient ? round2(grossProfitPerClient / costPerClient) : null,
    cashPayback: cashPerClient !== null && costPerClient ? round2(cashPerClient / costPerClient) : null,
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
  /** Calendar id → a therapist's own flat euros per session; others use STANDARD_RATES. */
  pay?: Map<number, number>;
}): ValueReport {
  const { histories, payments, days, range, now } = input;
  const pay = input.pay ?? new Map<number, number>();
  const payFor = (calendarId: number | null, sessionNumber: number) => {
    const own = calendarId === null ? undefined : pay.get(calendarId);
    return own ?? standardPay(sessionNumber);
  };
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
    // Sessions held in the 30 days (free calls cost nothing; cancelled ones
    // aren't in the history). Future ones aren't paid yet.
    // The rate goes by the client's session number with that therapist.
    const withTherapist = new Map<number | null, number>();
    for (const session of history.sessions) {
      if (session.at >= end || session.at > now) break;
      if (session.kind === "intro") continue;
      const number = (withTherapist.get(session.calendarId) ?? 0) + 1;
      withTherapist.set(session.calendarId, number);
      if (session.at < start) continue;
      tally.sessions++;
      tally.payCents += Math.round(payFor(session.calendarId, number) * 100);
    }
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
    total.sessions += t.sessions;
    total.payCents += t.payCents;
    total.spend += t.spend;
    total.incomplete ||= t.incomplete;
    for (const k of PAYMENT_KINDS) total.kinds[k] += t.kinds[k];
  }

  return {
    range,
    months: months.map((p) => ({ month: p.key, ...finish(tallies.get(p.key)!) })),
    totals: finish(total),
    windowDays: WINDOW_DAYS,
    standardRates: STANDARD_RATES,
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
