// "Lifetime value" page in the Churn section (admin-analytics?action=ltv):
// what each month's new clients are worth 6, 12 and 24 months on, so
// lifetime value is read from clients who have had the time, not from an
// average that mixes new and old clients.
//
//   Cohort        — as on the First 30 days board: clients grouped by the month
//                   of their first-ever booking (free call included). Only
//                   clients with an email count.
//   Horizon       — 6, 12 or 24 calendar months from that first booking. A
//                   cohort's figure for a horizon is complete once every
//                   client in it has had that long; until then it's shown as
//                   "so far" and left out of the averages.
//   Sessions      — paid therapy and assessment sessions held in the horizon
//                   (free calls and cancelled sessions don't count).
//   Cash          — succeeded Stripe payments (less refunds) with the client's
//                   email in the horizon, as on the First 30 days board.
//                   Months before the Stripe copy starts have no cash figure.
//   Gross profit  — cash less therapist pay for those sessions (standard rates
//                   by the client's session number with that therapist, or a
//                   therapist's own rate).
//   Ad cost       — the cohort month's ad spend plus VAT ÷ new clients, as on
//                   the Marketing board. LTV:CAC = gross profit per client ÷
//                   that.
//
// Pure functions, tested in ltv.test.ts.

import { type CustomerHistory, dublinDate, monthStart } from "./logic.ts";
import { type MarketingDay, REPORTING_CURRENCY, VAT_RATE, ratio } from "./marketing.ts";
import { type Payment, PAYMENT_LEAD_MS, STANDARD_RATES, standardPay } from "./value.ts";

export const LTV_HORIZONS = [6, 12, 24] as const;
export type LtvHorizon = (typeof LTV_HORIZONS)[number];
const LONGEST = 24;
/** Starting months offered. */
export const LTV_COHORT_COUNTS = [12, 24, 36] as const;
export const DEFAULT_LTV_COHORT_COUNT = 36;
/** Cohorts smaller than this are flagged as a small sample. */
export const SMALL_LTV_COHORT = 10;
/** Session-count buckets for the 12-month spread (last one open-ended). */
export const SESSION_BUCKETS = [
  { from: 0, to: 0 },
  { from: 1, to: 1 },
  { from: 2, to: 3 },
  { from: 4, to: 7 },
  { from: 8, to: 11 },
  { from: 12, to: null },
] as const;
export const SPREAD_HORIZON: LtvHorizon = 12;

/** The same instant n calendar months later (UTC). */
export function addMonthsMs(ms: number, n: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.getTime();
}

/** "2026-10-01" plus n months. */
function addMonthKey(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

const emailOf = (key: string) => (key.startsWith("email:") ? key.slice("email:".length) : null);

interface Tally {
  clients: number;
  /** Had at least one paid session in the horizon. */
  withSession: number;
  sessions: number;
  /** Clients whose cash is known (their month is inside the Stripe copy). */
  cashClients: number;
  cashCents: number;
  /** Therapist pay for the cashClients' sessions, so gross profit compares like with like. */
  cashPayCents: number;
  payCents: number;
}

const emptyTally = (): Tally => ({
  clients: 0,
  withSession: 0,
  sessions: 0,
  cashClients: 0,
  cashCents: 0,
  cashPayCents: 0,
  payCents: 0,
});

function addTally(into: Tally, t: Tally) {
  into.clients += t.clients;
  into.withSession += t.withSession;
  into.sessions += t.sessions;
  into.cashClients += t.cashClients;
  into.cashCents += t.cashCents;
  into.cashPayCents += t.cashPayCents;
  into.payCents += t.payCents;
}

export interface LtvFigures {
  clients: number;
  /** Clients with at least one paid session in the horizon. */
  withSession: number;
  sessions: number;
  /** sessions ÷ clients. */
  sessionsPerClient: number | null;
  /** sessions ÷ clients with a session: how many sessions a client who started has. */
  sessionsPerStarter: number | null;
  /** Euros; null when no client's cash is known. */
  cashPerClient: number | null;
  therapistPayPerClient: number | null;
  grossProfitPerClient: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const perClient = (cents: number, clients: number) => (clients > 0 ? round2(cents / 100 / clients) : null);

function figures(t: Tally): LtvFigures {
  const per = ratio(t.sessions, t.clients);
  const perStarter = ratio(t.sessions, t.withSession);
  return {
    clients: t.clients,
    withSession: t.withSession,
    sessions: t.sessions,
    sessionsPerClient: per === null ? null : round2(per),
    sessionsPerStarter: perStarter === null ? null : round2(perStarter),
    cashPerClient: perClient(t.cashCents, t.cashClients),
    therapistPayPerClient: perClient(t.cashPayCents, t.cashClients),
    grossProfitPerClient: perClient(t.cashCents - t.cashPayCents, t.cashClients),
  };
}

export interface LtvCell extends LtvFigures {
  /** Every client in the cohort has had the full horizon. */
  complete: boolean;
  /** gross profit per client ÷ ad cost per client. */
  ltvToCac: number | null;
}

export interface LtvCohort {
  /** First of the month. */
  month: string;
  newClients: number;
  /** Ad spend plus VAT ÷ new clients; null with no spend recorded. */
  costPerClient: number | null;
  /** Cash is known for this month (it's inside the Stripe copy). */
  cashKnown: boolean;
  smallSample: boolean;
  horizons: Record<LtvHorizon, LtvCell>;
}

export interface LtvAverage extends LtvFigures {
  /** Complete cohorts counted. */
  cohorts: number;
  /** Weighted ad cost per client over the same cohorts (where spend is recorded). */
  costPerClient: number | null;
  ltvToCac: number | null;
}

export interface LtvCurvePoint {
  /** Months since the first booking. */
  month: number;
  /** Clients who have had this many months. */
  clients: number;
  sessionsPerClient: number | null;
  cashPerClient: number | null;
  grossProfitPerClient: number | null;
}

export interface LtvSpreadBucket {
  from: number;
  to: number | null;
  clients: number;
  share: number | null;
}

export interface LtvReport {
  horizons: readonly LtvHorizon[];
  cohorts: LtvCohort[];
  average: Record<LtvHorizon, LtvAverage>;
  /** Average cumulative value by month since the first booking, across every cohort that has reached it. */
  curve: LtvCurvePoint[];
  /** How many sessions clients had in their first SPREAD_HORIZON months (complete cohorts). */
  spread: LtvSpreadBucket[];
  spreadHorizon: LtvHorizon;
  standardRates: typeof STANDARD_RATES;
  /** Clients without an email, left out. */
  unverified: number;
}

export interface LtvParams {
  count: number;
}

export function parseLtvParams(search: URLSearchParams): LtvParams | string {
  const raw = search.get("count");
  if (raw === null) return { count: DEFAULT_LTV_COHORT_COUNT };
  const count = Number(raw);
  return (LTV_COHORT_COUNTS as readonly number[]).includes(count)
    ? { count }
    : `count must be one of ${LTV_COHORT_COUNTS.join(", ")}`;
}

/** The starting months shown: the `count` most recent, oldest first, ending with this month. */
export function ltvMonths(count: number, now: number): string[] {
  const current = monthStart(dublinDate(now));
  return Array.from({ length: count }, (_, i) => addMonthKey(current, i - count + 1));
}

export function ltvReport(input: {
  histories: CustomerHistory[];
  payments: Payment[];
  days: MarketingDay[];
  params: LtvParams;
  now: number;
  /** Calendar id → a therapist's own flat euros per session; others use STANDARD_RATES. */
  pay?: Map<number, number>;
  /** Payments before this date (YYYY-MM-DD) aren't copied; null = all are. */
  paymentsFrom?: string | null;
}): LtvReport {
  const { histories, payments, days, now } = input;
  const pay = input.pay ?? new Map<number, number>();
  const paymentsFrom = input.paymentsFrom ?? null;
  const months = ltvMonths(input.params.count, now);
  const first = months[0];
  const monthSet = new Set(months);

  const byEmail = new Map<string, Payment[]>();
  for (const p of payments) {
    const list = byEmail.get(p.email);
    if (list) list.push(p);
    else byEmail.set(p.email, [p]);
  }

  // cohort month → horizon → tally; plus the curve and spread.
  const cells = new Map(months.map((m) => [m, new Map(LTV_HORIZONS.map((h) => [h, emptyTally()]))]));
  const curve = Array.from({ length: LONGEST }, () => ({ clients: 0, cashClients: 0, sessions: 0, cashCents: 0, payCents: 0 }));
  const spread = SESSION_BUCKETS.map(() => 0);
  let unverified = 0;

  for (const history of histories) {
    const start0 = history.sessions[0];
    if (!start0) continue;
    const start = start0.createdAt ?? start0.at;
    const month = monthStart(dublinDate(start));
    if (month < first || !monthSet.has(month)) continue;
    const email = emailOf(history.key);
    if (!history.verified || !email) {
      unverified++;
      continue;
    }
    const cashKnown = paymentsFrom === null || month >= paymentsFrom;

    // What happened in each month since the start: sessions, pay and cash.
    const bounds = Array.from({ length: LONGEST + 1 }, (_, i) => addMonthsMs(start, i));
    const sessions = new Array<number>(LONGEST).fill(0);
    const payCents = new Array<number>(LONGEST).fill(0);
    const cashCents = new Array<number>(LONGEST).fill(0);
    const withTherapist = new Map<number | null, number>();
    let i = 0;
    for (const s of history.sessions) {
      if (s.at > now || s.at >= bounds[LONGEST]) break;
      if (s.kind === "intro") continue;
      const n = (withTherapist.get(s.calendarId) ?? 0) + 1;
      withTherapist.set(s.calendarId, n);
      if (s.at < start) continue;
      while (s.at >= bounds[i + 1]) i++;
      sessions[i]++;
      const own = s.calendarId === null ? undefined : pay.get(s.calendarId);
      payCents[i] += Math.round((own ?? standardPay(n)) * 100);
    }
    if (cashKnown) {
      for (const p of byEmail.get(email) ?? []) {
        if (p.at < start - PAYMENT_LEAD_MS || p.at >= bounds[LONGEST] || p.at > now) continue;
        let j = 0;
        while (j < LONGEST - 1 && p.at >= bounds[j + 1]) j++;
        cashCents[j] += p.amount;
      }
    }

    const sum = (arr: number[], upTo: number) => arr.slice(0, upTo).reduce((a, b) => a + b, 0);
    for (const h of LTV_HORIZONS) {
      const t = cells.get(month)!.get(h)!;
      const held = sum(sessions, h);
      t.clients++;
      t.sessions += held;
      if (held > 0) t.withSession++;
      t.payCents += sum(payCents, h);
      if (cashKnown) {
        t.cashClients++;
        t.cashCents += sum(cashCents, h);
        t.cashPayCents += sum(payCents, h);
      }
    }
    for (let m = 1; m <= LONGEST; m++) {
      if (bounds[m] > now) break;
      const point = curve[m - 1];
      point.clients++;
      point.sessions += sum(sessions, m);
      if (cashKnown) {
        point.cashClients++;
        point.cashCents += sum(cashCents, m);
        point.payCents += sum(payCents, m);
      }
    }
    if (bounds[SPREAD_HORIZON] <= now) {
      const held = sum(sessions, SPREAD_HORIZON);
      const b = SESSION_BUCKETS.findIndex((k) => held >= k.from && (k.to === null || held <= k.to));
      spread[b]++;
    }
  }

  // Ad spend per cohort month.
  const spend = new Map<string, number>();
  for (const day of days) {
    if (day.currency !== REPORTING_CURRENCY) continue;
    const m = monthStart(day.day);
    if (monthSet.has(m)) spend.set(m, (spend.get(m) ?? 0) + day.spend);
  }

  const cohorts: LtvCohort[] = months.map((month) => {
    const tallies = cells.get(month)!;
    const newClients = tallies.get(6)!.clients;
    const spendIncVat = (spend.get(month) ?? 0) * (1 + VAT_RATE);
    const cost = spendIncVat > 0 && newClients > 0 ? round2(spendIncVat / newClients) : null;
    // The last client in the month starts on its last day at the latest.
    const lastStart = Date.parse(`${addMonthKey(month, 1)}T00:00:00Z`);
    const horizons = Object.fromEntries(
      LTV_HORIZONS.map((h) => {
        const f = figures(tallies.get(h)!);
        const ltvToCac = f.grossProfitPerClient !== null && cost ? round2(f.grossProfitPerClient / cost) : null;
        return [h, { ...f, complete: addMonthsMs(lastStart, h) <= now, ltvToCac }];
      })
    ) as Record<LtvHorizon, LtvCell>;
    return {
      month,
      newClients,
      costPerClient: cost,
      cashKnown: paymentsFrom === null || month >= paymentsFrom,
      smallSample: newClients < SMALL_LTV_COHORT,
      horizons,
    };
  });

  const average = Object.fromEntries(
    LTV_HORIZONS.map((h) => {
      const total = emptyTally();
      let counted = 0;
      let spendSum = 0;
      let spendClients = 0;
      for (const c of cohorts) {
        if (!c.horizons[h].complete || c.newClients === 0) continue;
        counted++;
        addTally(total, cells.get(c.month)!.get(h)!);
        if (c.costPerClient !== null && c.cashKnown) {
          spendSum += c.costPerClient * c.newClients;
          spendClients += c.newClients;
        }
      }
      const f = figures(total);
      const cost = spendClients > 0 ? round2(spendSum / spendClients) : null;
      const ltvToCac = f.grossProfitPerClient !== null && cost ? round2(f.grossProfitPerClient / cost) : null;
      return [h, { ...f, cohorts: counted, costPerClient: cost, ltvToCac }];
    })
  ) as Record<LtvHorizon, LtvAverage>;

  const spreadTotal = spread.reduce((a, b) => a + b, 0);
  return {
    horizons: LTV_HORIZONS,
    cohorts,
    average,
    curve: curve
      .map((p, i) => ({
        month: i + 1,
        clients: p.clients,
        sessionsPerClient: p.clients > 0 ? round2(p.sessions / p.clients) : null,
        cashPerClient: perClient(p.cashCents, p.cashClients),
        grossProfitPerClient: perClient(p.cashCents - p.payCents, p.cashClients),
      }))
      .filter((p) => p.clients > 0),
    spread: SESSION_BUCKETS.map((b, i) => ({
      from: b.from,
      to: b.to,
      clients: spread[i],
      share: spreadTotal > 0 ? spread[i] / spreadTotal : null,
    })),
    spreadHorizon: SPREAD_HORIZON,
    standardRates: STANDARD_RATES,
    unverified,
  };
}
