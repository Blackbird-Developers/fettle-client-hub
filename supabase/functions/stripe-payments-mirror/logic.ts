// Pure logic for stripe-payments-mirror: which Stripe payments to keep and
// how to describe them, and which date ranges each run copies. No Deno or
// network imports, so it runs under Vitest (logic.test.ts).

import { addDays } from "../admin-customer-insights/logic.ts";

/** Days per Stripe request range. */
export const RANGE_DAYS = 30;
/** The rolling window every run re-reads (refunds land after the payment). */
export const REFRESH_PAST_DAYS = 90;
/** How far back the one-off history copy goes. */
export const HISTORY_START_DATE = "2019-01-01";
/** History ranges copied per run. */
export const BACKFILL_RANGES_PER_RUN = 24;
/** Days the 30-minute "refresh" step re-copies (pg_cron, stripe-copy-refresh). */
export const RECENT_DAYS = 3;
/**
 * acuity_appointment_id was added on 18 Dec 2026. Payments copied before then
 * get it from a one-off refill back to this date (the Reconciliation page's
 * year, plus the months its matching looks back over).
 */
export const APPOINTMENT_HISTORY_START = "2025-06-01";
/**
 * The fee was added on 18 Dec 2026. Payments copied before then get it from
 * a one-off refill back to HISTORY_START_DATE, after the appointment refill.
 */
export const FEE_HISTORY_START = HISTORY_START_DATE;

export type PaymentOrigin = "website" | "hub" | "other";
export type PaymentKind = "session" | "bundle" | "assessment" | "psychiatry" | "other";

/** The fields of a Stripe PaymentIntent (latest_charge expanded) this copy reads. */
export interface StripePaymentIntent {
  id: string;
  status: string;
  /** Seconds, as Stripe sends it. */
  created: number;
  currency: string;
  amount_received: number;
  description?: string | null;
  receipt_email?: string | null;
  metadata?: Record<string, string> | null;
  latest_charge?:
    | string
    | {
        amount_refunded?: number | null;
        billing_details?: { email?: string | null } | null;
        /** Expanded when the key can read balance transactions. */
        balance_transaction?: string | { fee?: number | null } | null;
      }
    | null;
}

export interface PaymentRow {
  id: string;
  created: string;
  email: string | null;
  currency: string;
  amount_received: number;
  amount_refunded: number;
  origin: PaymentOrigin;
  kind: PaymentKind;
  /** The Acuity appointment a My Fettle payment says it paid for (metadata). */
  acuity_appointment_id: number | null;
  /** Stripe's fee in cents; null when it wasn't read. */
  fee: number | null;
  synced_at: string;
}

function normaliseEmail(raw: string | null | undefined): string | null {
  const email = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

/** Website and hub checkouts mark their payments; anything else is "other". */
export function paymentOrigin(description: string, metadata: Record<string, string>): PaymentOrigin {
  const d = description.trim().toLowerCase();
  if (d.startsWith("[myfettlehub]") || metadata.source === "myfettlehub") return "hub";
  if (d.startsWith("[website]")) return "website";
  return "other";
}

/** What a payment was for, from its description and metadata. */
export function paymentKind(description: string, metadata: Record<string, string>): PaymentKind {
  const text = [description, metadata.type, metadata.package_name, metadata.appointment_type, metadata.product]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (/bundle|package|\d+\s*therapy sessions|\d+\s*x\s*\d+\s*min/.test(text)) return "bundle";
  if (/psychiatr/.test(text)) return "psychiatry";
  if (/assessment|adhd|autism|diagnos/.test(text)) return "assessment";
  if (/session|therapy|counsel|consult/.test(text)) return "session";
  return "other";
}

/** The appointment id a payment's metadata names (My Fettle stamps acuity_appointment_id). */
export function appointmentIdFromMetadata(metadata: Record<string, string>): number | null {
  const raw = String(metadata.acuity_appointment_id ?? "").trim();
  if (!/^\d{1,15}$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** A Stripe payment as a row; null unless it took money. Keeps no description or name. */
export function toPaymentRow(pi: StripePaymentIntent, syncedAt: string): PaymentRow | null {
  if (pi.status !== "succeeded" || !(pi.amount_received > 0)) return null;
  const description = pi.description ?? "";
  const metadata = pi.metadata ?? {};
  const charge = typeof pi.latest_charge === "object" && pi.latest_charge !== null ? pi.latest_charge : null;
  const refunded = Math.min(Math.max(charge?.amount_refunded ?? 0, 0), pi.amount_received);
  const balance = typeof charge?.balance_transaction === "object" ? charge.balance_transaction : null;
  const fee = typeof balance?.fee === "number" && Number.isFinite(balance.fee) ? Math.max(Math.round(balance.fee), 0) : null;
  return {
    id: pi.id,
    created: new Date(pi.created * 1000).toISOString(),
    email: normaliseEmail(metadata.email ?? pi.receipt_email ?? charge?.billing_details?.email ?? null),
    currency: (pi.currency || "eur").toLowerCase(),
    amount_received: pi.amount_received,
    amount_refunded: refunded,
    origin: paymentOrigin(description, metadata),
    kind: paymentKind(description, metadata),
    acuity_appointment_id: appointmentIdFromMetadata(metadata),
    fee,
    synced_at: syncedAt,
  };
}

/** Splits [minDate, maxDate] into consecutive ranges of `days`. */
export function dateRanges(minDate: string, maxDate: string, days = RANGE_DAYS): [string, string][] {
  const ranges: [string, string][] = [];
  for (let from = minDate; from <= maxDate; from = addDays(from, days)) {
    const to = addDays(from, days - 1);
    ranges.push([from, to < maxDate ? to : maxDate]);
  }
  return ranges;
}

/** The rolling window every run re-reads, up to today. */
export function refreshWindow(today: string): { minDate: string; maxDate: string } {
  return { minDate: addDays(today, -REFRESH_PAST_DAYS), maxDate: today };
}

/** The next history ranges, newest first, from where the copy got to back to HISTORY_START_DATE. */
export function backfillRanges(
  backfilledFrom: string | null,
  today: string,
  limit = BACKFILL_RANGES_PER_RUN
): [string, string][] {
  let to = addDays(backfilledFrom ?? refreshWindow(today).minDate, -1);
  const ranges: [string, string][] = [];
  while (to >= HISTORY_START_DATE && ranges.length < limit) {
    const candidate = addDays(to, -(RANGE_DAYS - 1));
    const from = candidate > HISTORY_START_DATE ? candidate : HISTORY_START_DATE;
    ranges.push([from, to]);
    to = addDays(from, -1);
  }
  return ranges;
}

/** The 30-minute refresh: the last RECENT_DAYS days, up to today. */
export function recentWindow(today: string): { minDate: string; maxDate: string } {
  return { minDate: addDays(today, -(RECENT_DAYS - 1)), maxDate: today };
}

/**
 * The one-off refill of acuity_appointment_id: history ranges, newest first,
 * from where it got to (or the start of the refresh window) back to
 * APPOINTMENT_HISTORY_START. Copied as history ranges by the workflow.
 */
export function appointmentRefillRanges(
  filledFrom: string | null,
  today: string,
  limit = BACKFILL_RANGES_PER_RUN
): [string, string][] {
  let to = addDays(filledFrom ?? refreshWindow(today).minDate, -1);
  const ranges: [string, string][] = [];
  while (to >= APPOINTMENT_HISTORY_START && ranges.length < limit) {
    const candidate = addDays(to, -(RANGE_DAYS - 1));
    const from = candidate > APPOINTMENT_HISTORY_START ? candidate : APPOINTMENT_HISTORY_START;
    ranges.push([from, to]);
    to = addDays(from, -1);
  }
  return ranges;
}

/**
 * The one-off fee refill: history ranges, newest first, from where it got to
 * (or the start of the refresh window) back to FEE_HISTORY_START.
 */
export function feeRefillRanges(filledFrom: string | null, today: string, limit = BACKFILL_RANGES_PER_RUN): [string, string][] {
  let to = addDays(filledFrom ?? refreshWindow(today).minDate, -1);
  const ranges: [string, string][] = [];
  while (to >= FEE_HISTORY_START && ranges.length < limit) {
    const candidate = addDays(to, -(RANGE_DAYS - 1));
    const from = candidate > FEE_HISTORY_START ? candidate : FEE_HISTORY_START;
    ranges.push([from, to]);
    to = addDays(from, -1);
  }
  return ranges;
}

/** After copying [minDate, maxDate], the new "copied from" date, only if it joins onto what's copied. */
export function nextBackfilledFrom(current: string | null, today: string, minDate: string, maxDate: string): string | null {
  const start = current ?? refreshWindow(today).minDate;
  if (addDays(maxDate, 1) < start) return current;
  return minDate < start ? minDate : start;
}

/** Stripe's created filter for a Dublin-agnostic UTC day range (whole days, inclusive). */
export function createdFilter(minDate: string, maxDate: string): { gte: number; lt: number } {
  return {
    gte: Math.floor(Date.parse(`${minDate}T00:00:00Z`) / 1000),
    lt: Math.floor(Date.parse(`${addDays(maxDate, 1)}T00:00:00Z`) / 1000),
  };
}
