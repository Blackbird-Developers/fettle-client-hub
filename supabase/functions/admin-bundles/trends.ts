// Bundles over time: month-by-month figures for the Bundles page's trends
// chart, rebuilt from the certificates and the bundles' sessions. Pure logic
// (no Deno or network imports) so Vitest can test it.
//
// Acuity only says what's left on a bundle TODAY, so history is rebuilt:
// - Bought: Acuity's created date, else the first session booked with the
//   code, else the first session we can tie to it.
// - Credits used: one per completed session tied to the bundle (booked with
//   its code; failing that, the customer's sessions from the purchase date
//   on), up to the credits used today. Credits used that have no session we
//   can see (older than the history kept) count as used on the purchase date.
// - Expiry: today's expiry date (Acuity doesn't keep earlier ones).
//
// "Stock" figures (active, stalled, not started, utilisation) are taken at
// the end of each month. For the current month they're as of now.

import {
  type AcuityAppointment,
  DAY_MS,
  appointmentTime,
  isSession,
  normalizeEmail,
} from "../admin-customer-insights/logic.ts";
import {
  type AcuityCertificate,
  BUNDLE_PRODUCTS,
  NOT_STARTED_AFTER_DAYS,
  STALLED_AFTER_DAYS,
  bundleEmail,
  isSessionBundle,
  remainingCredits,
} from "./logic.ts";

/** Months shown, including the current one. */
export const TREND_MONTHS = 12;

/** An appointment with the time it was booked, when known. */
export type TrendAppointment = AcuityAppointment & { datetimeCreated?: string | null };

export interface BundleTrendMonth {
  /** "2026-11" */
  month: string;
  /** True for the current month: its figures are as of now and still moving. */
  partial: boolean;

  // At the end of the month (or now, for the current month)
  /** Credits left, not expired. */
  active: number;
  /** Active, used at least once, no session in 30+ days and nothing booked. */
  stalled: number;
  /** Active, nothing used or booked 14+ days after purchase. */
  notStarted: number;
  /** Mean share of credits used across active bundles of known size, 0–100. */
  utilisation: number | null;
  /** Credits left on active bundles. */
  unusedCredits: number;

  // During the month
  /** Bundles bought. */
  bought: number;
  /** Of those, bought by a customer who'd had a bundle before. */
  repeatBought: number;
  /** Bundles whose last credit was used. */
  usedUp: number;
  /** Bundles that expired with credits left, and how many credits that was. */
  expiredWithCredits: number;
  creditsLost: number;
  /** Bundle sessions held. */
  sessions: number;
  /** Customers who held an active bundle at some point in the month. */
  members: number;
  /** sessions ÷ members, to 1 decimal. */
  sessionsPerMember: number | null;
}

export interface BundleTrends {
  months: BundleTrendMonth[];
  /** Bundles left out of the history because no purchase date could be found. */
  undated: number;
}

interface BundleHistory {
  customer: string;
  boughtAt: number;
  expiresAt: number | null;
  /** Total credits, and whether the product (so the total) is known. */
  total: number;
  knownSize: boolean;
  /** Time each used credit we can date was used, in order. */
  usedAt: number[];
  /** Credits used with no session we can see: counted as used on purchase. */
  undatedUsed: number;
  /** Sessions tied to the bundle: when held and when booked. */
  sessions: { at: number; bookedAt: number | null }[];
}

const codeKey = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();

/** Start of the UTC month holding `ms`, moved by `offset` months. */
export function monthStart(ms: number, offset = 0): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1);
}

const monthLabel = (ms: number) => new Date(ms).toISOString().slice(0, 7);

function bookedAtOf(appt: TrendAppointment): number | null {
  const ms = appt.datetimeCreated ? Date.parse(appt.datetimeCreated) : NaN;
  return Number.isNaN(ms) ? null : ms;
}

export function bundleHistories(
  certificates: AcuityCertificate[],
  appointments: TrendAppointment[],
  now: number
): { histories: BundleHistory[]; undated: number } {
  const byCode = new Map<string, TrendAppointment[]>();
  const byEmail = new Map<string, TrendAppointment[]>();
  const seen = new Set<number>();
  for (const appt of [...appointments].sort((a, b) => appointmentTime(a) - appointmentTime(b))) {
    if (appt.canceled || seen.has(appt.id) || Number.isNaN(appointmentTime(appt))) continue;
    seen.add(appt.id);
    const code = codeKey(appt.certificate);
    if (code) byCode.set(code, [...(byCode.get(code) ?? []), appt]);
    const email = normalizeEmail(appt.email);
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), appt]);
  }

  const histories: BundleHistory[] = [];
  let undated = 0;
  const seenCerts = new Set<number>();
  for (const cert of certificates) {
    if (!isSessionBundle(cert) || seenCerts.has(cert.id)) continue;
    seenCerts.add(cert.id);
    const product = cert.productID ? BUNDLE_PRODUCTS[String(cert.productID)] : undefined;
    const remaining = remainingCredits(cert);
    const coded = byCode.get(codeKey(cert.certificate)) ?? [];
    const email = bundleEmail(cert) ?? normalizeEmail(coded[0]?.email);

    const createdMs = cert.createdDate ? Date.parse(cert.createdDate) : NaN;
    let boughtAt = Number.isNaN(createdMs) ? null : createdMs;
    if (boughtAt === null && coded.length > 0) boughtAt = appointmentTime(coded[0]!);

    // Sessions booked with the code; without any, the customer's own sessions since purchase.
    let tied = coded;
    if (tied.length === 0 && email) {
      const own = (byEmail.get(email) ?? []).filter(isSession);
      tied = boughtAt === null ? [] : own.filter((a) => appointmentTime(a) >= boughtAt! - DAY_MS);
    }
    if (boughtAt === null) {
      undated++;
      continue;
    }

    const done = tied.filter((a) => appointmentTime(a) < now).map(appointmentTime);
    const total = product ? Math.max(product.sessions, remaining) : remaining + done.length;
    const used = Math.max(0, total - remaining);
    const usedAt = done.slice(0, used);

    const expiresMs = cert.expiration ? Date.parse(cert.expiration) : NaN;
    histories.push({
      customer: email ? `email:${email}` : `cert:${cert.id}`,
      boughtAt,
      expiresAt: Number.isNaN(expiresMs) ? null : expiresMs,
      total,
      knownSize: Boolean(product),
      usedAt,
      undatedUsed: used - usedAt.length,
      sessions: tied.map((a) => ({ at: appointmentTime(a), bookedAt: bookedAtOf(a) })),
    });
  }
  return { histories, undated };
}

const usedBy = (h: BundleHistory, t: number) =>
  (h.boughtAt <= t ? h.undatedUsed : 0) + h.usedAt.filter((u) => u <= t).length;

/** When the last credit went, or null if credits are left. */
function finishedAt(h: BundleHistory): number | null {
  if (h.undatedUsed + h.usedAt.length < h.total) return null;
  return h.usedAt.length > 0 ? h.usedAt[h.usedAt.length - 1]! : h.boughtAt;
}

/** Credits left and not expired at time t. */
function isActive(h: BundleHistory, t: number): boolean {
  if (h.boughtAt > t) return false;
  if (h.expiresAt !== null && h.expiresAt <= t) return false;
  return usedBy(h, t) < h.total;
}

/** A session was already booked at t for a time after t. */
function hasBookedAhead(h: BundleHistory, t: number): boolean {
  return h.sessions.some(
    (s) =>
      s.at > t &&
      // Booking time unknown: assume it was booked if it's within the stall window.
      (s.bookedAt !== null ? s.bookedAt <= t : s.at - t <= STALLED_AFTER_DAYS * DAY_MS)
  );
}

function lastSessionBefore(h: BundleHistory, t: number): number | null {
  let last: number | null = null;
  for (const s of h.sessions) if (s.at <= t && (last === null || s.at > last)) last = s.at;
  return last;
}

export function buildBundleTrends(
  certificates: AcuityCertificate[],
  appointments: TrendAppointment[],
  now: number,
  months = TREND_MONTHS
): BundleTrends {
  const { histories, undated } = bundleHistories(certificates, appointments, now);

  // First purchase per customer, for repeat purchases.
  const firstBought = new Map<string, number>();
  for (const h of histories) {
    const earlier = firstBought.get(h.customer);
    if (earlier === undefined || h.boughtAt < earlier) firstBought.set(h.customer, h.boughtAt);
  }

  const out: BundleTrendMonth[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const start = monthStart(now, -i);
    const nextStart = monthStart(now, -i + 1);
    const partial = i === 0;
    const end = partial ? now : nextStart - 1;

    let active = 0;
    let stalled = 0;
    let notStarted = 0;
    let unusedCredits = 0;
    const utilisations: number[] = [];
    let bought = 0;
    let repeatBought = 0;
    let usedUp = 0;
    let expiredWithCredits = 0;
    let creditsLost = 0;
    let sessions = 0;
    const members = new Set<string>();

    for (const h of histories) {
      const used = usedBy(h, end);
      if (isActive(h, end)) {
        active++;
        unusedCredits += h.total - used;
        if (h.knownSize) utilisations.push((used / h.total) * 100);
        const ahead = hasBookedAhead(h, end);
        if (used === 0) {
          if (!ahead && end - h.boughtAt >= NOT_STARTED_AFTER_DAYS * DAY_MS) notStarted++;
        } else {
          const last = lastSessionBefore(h, end);
          if (!ahead && (last === null || end - last >= STALLED_AFTER_DAYS * DAY_MS)) stalled++;
        }
      }

      if (h.boughtAt >= start && h.boughtAt <= end) {
        bought++;
        if ((firstBought.get(h.customer) ?? h.boughtAt) < h.boughtAt) repeatBought++;
      }
      const finished = finishedAt(h);
      if (finished !== null && finished >= start && finished <= end) usedUp++;
      if (h.expiresAt !== null && h.expiresAt >= start && h.expiresAt <= end) {
        const left = h.total - usedBy(h, h.expiresAt);
        if (left > 0) {
          expiredWithCredits++;
          creditsLost += left;
        }
      }
      const inMonth = h.usedAt.filter((u) => u >= start && u <= end).length;
      sessions += inMonth;
      // Held an active bundle at some point in the month.
      if (isActive(h, Math.max(start, h.boughtAt)) && h.boughtAt <= end) members.add(h.customer);
      else if (inMonth > 0) members.add(h.customer);
    }

    out.push({
      month: monthLabel(start),
      partial,
      active,
      stalled,
      notStarted,
      utilisation: utilisations.length ? Math.round(utilisations.reduce((a, b) => a + b, 0) / utilisations.length) : null,
      unusedCredits,
      bought,
      repeatBought,
      usedUp,
      expiredWithCredits,
      creditsLost,
      sessions,
      members: members.size,
      sessionsPerMember: members.size ? Math.round((sessions / members.size) * 10) / 10 : null,
    });
  }
  return { months: out, undated };
}
