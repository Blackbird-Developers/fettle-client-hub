// admin-changes: one number per day for each of the Changes page's figures,
// built from the copies the other admin pages read (Acuity sessions and free
// calls, booking funnel visits, Stripe payments, ad spend). Same definitions
// as those pages, so the figures agree with them.

import { type SessionRow, buildHistories, dublinDate } from "../admin-analytics/logic.ts";
import { type FunnelSession, visitMilestones } from "../admin-analytics/funnel.ts";
import { type RevenuePayment, netCents } from "../admin-analytics/revenue.ts";
import { type MarketingDay, REPORTING_CURRENCY } from "../admin-analytics/marketing.ts";
import { type BaseMetricId, type DailySeries, BASE_METRICS, dayDiff } from "./readout.ts";

/** A free call booking: when it was made (ms, null if Acuity didn't say) and whether it was cancelled. */
export interface FreeCallBooking {
  createdAt: number | null;
  canceled: boolean;
}

/** admin_analytics_consultations() rows: [id, key, at, created, canceled, type, ...]. */
export function parseFreeCallBookings(raw: unknown): FreeCallBooking[] {
  if (!Array.isArray(raw)) return [];
  const out: FreeCallBooking[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || typeof item[0] !== "number") continue;
    out.push({ createdAt: typeof item[3] === "number" ? item[3] : null, canceled: item[4] === true });
  }
  return out;
}

export interface SeriesInput {
  from: string;
  to: string;
  sessions: SessionRow[];
  freeCalls: FreeCallBooking[];
  visits: FunnelSession[];
  payments: RevenuePayment[];
  adDays: MarketingDay[];
}

/** Daily figures from `from` to `to` for every base metric. */
export function buildSeries(input: SeriesInput): DailySeries {
  const { from, to } = input;
  const length = dayDiff(from, to) + 1;
  const values = Object.fromEntries(BASE_METRICS.map((id) => [id, new Array<number>(length).fill(0)])) as Record<
    BaseMetricId,
    number[]
  >;
  const since = Object.fromEntries(BASE_METRICS.map((id) => [id, null])) as Record<BaseMetricId, string | null>;

  const add = (metric: BaseMetricId, date: string, amount = 1) => {
    if (since[metric] === null || date < since[metric]!) since[metric] = date;
    if (date < from || date > to) return;
    values[metric][dayDiff(from, date)] += amount;
  };

  // Sessions: new clients (first paid session, by when it was booked) and all bookings.
  for (const history of buildHistories(input.sessions)) {
    for (const session of history.sessions) {
      if (session.createdDate === null) continue;
      add("bookings", session.createdDate);
      if (session.number === 1 && history.verified) add("new_clients", session.createdDate);
    }
  }
  // An unverified client's first booking still means the copy has figures from then.
  if (since.new_clients !== null && since.bookings !== null && since.bookings < since.new_clients) {
    since.new_clients = since.bookings;
  }

  for (const call of input.freeCalls) {
    if (call.canceled || call.createdAt === null) continue;
    add("free_calls", dublinDate(call.createdAt));
  }

  for (const visit of input.visits) {
    const m = visitMilestones(visit);
    const date = dublinDate(visit.startedAt);
    const opened = visit.flow === "website" ? "website_opened" : "hub_opened";
    const booked = visit.flow === "website" ? "website_booked" : "hub_booked";
    // A visit, opened or not, shows the tracker was running that day.
    add(opened, date, m.opened ? 1 : 0);
    add(booked, date, m.booked ? 1 : 0);
  }

  for (const payment of input.payments) add("revenue", dublinDate(payment.at), netCents(payment) / 100);

  for (const day of input.adDays) {
    if (day.currency !== REPORTING_CURRENCY) continue;
    add("ad_spend", day.day, day.spend);
  }

  for (const id of ["revenue", "ad_spend"] as const) {
    values[id] = values[id].map((v) => Math.round(v * 100) / 100);
  }
  return {
    from,
    to,
    metrics: Object.fromEntries(BASE_METRICS.map((id) => [id, { since: since[id], values: values[id] }])) as DailySeries["metrics"],
  };
}
