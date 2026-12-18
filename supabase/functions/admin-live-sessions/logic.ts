// Pure logic for the admin "Live sessions" page: which client sessions are
// happening now, about to start or ended in the last day, and whether each
// client has their next one booked. No Deno or network imports, so the same
// file runs in the edge function, the browser and Vitest (logic.test.ts).
//
// Definitions:
//   - Sessions are therapy, introductory calls, assessments and psychiatry
//     (isSession). Care team calls and free consultations are left out.
//   - A session ends at its booked start plus its booked length. Acuity doesn't
//     record when a call really ends, so one that runs over still shows as
//     ended on time.
//   - Next booking: the client's earliest later session that isn't cancelled.
//   - After ENDED_HOURS a session leaves this page. The Not booked back page
//     picks clients up at about the same point.

import {
  type AcuityAppointment,
  type SessionKind,
  appointmentTime,
  classifyAppointment,
  customerKey,
  isSession,
  normalizeEmail,
} from "../admin-customer-insights/logic.ts";

import {
  type PaidBy,
  type PaymentColour,
  type PaymentStatus,
  type ReconAppointment,
  type ReconPayment,
  fromAcuity,
  reconcile,
} from "../admin-reconciliation/logic.ts";

export const ENDED_HOURS = 24;
export const UPCOMING_HOURS = 3;
/** Fettle's usual session length, for a booking with no usable length. */
export const DEFAULT_MINUTES = 50;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** An appointment as Acuity lists it, with its length in minutes ("50"). */
export interface LiveAppointment extends AcuityAppointment {
  duration?: string | number | null;
}

export interface LiveSession {
  /** Acuity appointment id. */
  id: number;
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  kind: Extract<SessionKind, "therapy" | "intro" | "assessment">;
  therapist: string | null;
  startsAt: number;
  endsAt: number;
  /** Which therapy session this is for the client (1 = first); null for other kinds or when unknown. */
  sessionNumber: number | null;
  /** Booked with a bundle code. */
  onBundle: boolean;
  /** Their next session, or null when nothing is booked after this one. */
  nextAt: number | null;
  /**
   * Whether it's paid, for sessions starting in the next UPCOMING_HOURS
   * (admin-reconciliation's rules, checked against Acuity and Stripe as they
   * are now). Absent for other sessions or when the check couldn't run.
   */
  payment?: LivePayment | null;
  /** The therapist's email in Acuity, for sessions not paid. */
  therapistEmail?: string | null;
}

export interface LivePayment {
  status: PaymentStatus;
  colour: PaymentColour;
  paidBy: PaidBy | null;
  priceCents: number | null;
  /** Marked paid in Acuity but not found in Stripe, or similar: worth a look. */
  check: boolean;
  note: string | null;
  /** Acuity labels on the booking, e.g. "Card Declined". */
  labels: string[];
}

export interface LiveSessionsResponse {
  generatedAt: string;
  sessions: LiveSession[];
  /** Days Acuity couldn't list in full; next bookings may be missing. */
  incompleteDates: string[];
  /** "unavailable" when payments couldn't be checked: the page then accuses nobody. */
  paymentCheck?: "ok" | "unavailable";
}

export function sessionMinutes(duration: string | number | null | undefined): number {
  const minutes = Number(duration);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_MINUTES;
}

const text = (value: string | null | undefined) => (value ?? "").trim() || null;

/**
 * The page's sessions, soonest first. `earlierTherapy` is each client's number
 * of therapy sessions before the appointments passed in, or null when it
 * couldn't be read.
 */
export function buildLiveSessions(
  appointments: LiveAppointment[],
  earlierTherapy: ReadonlyMap<string, number> | null,
  now: number
): LiveSession[] {
  const byClient = new Map<string, LiveAppointment[]>();
  const seen = new Set<number>();
  for (const appt of appointments) {
    if (appt.canceled || seen.has(appt.id) || Number.isNaN(appointmentTime(appt)) || !isSession(appt)) continue;
    seen.add(appt.id);
    const key = customerKey(appt);
    byClient.set(key, [...(byClient.get(key) ?? []), appt]);
  }

  const sessions: LiveSession[] = [];
  for (const [key, list] of byClient) {
    list.sort((a, b) => appointmentTime(a) - appointmentTime(b));
    let therapyCount = earlierTherapy?.get(key) ?? 0;
    list.forEach((appt, index) => {
      const kind = classifyAppointment(appt) as LiveSession["kind"];
      if (kind === "therapy") therapyCount++;
      const startsAt = appointmentTime(appt);
      const endsAt = startsAt + sessionMinutes(appt.duration) * MINUTE_MS;
      if (endsAt <= now - ENDED_HOURS * HOUR_MS || startsAt > now + UPCOMING_HOURS * HOUR_MS) return;
      const next = list[index + 1];
      sessions.push({
        id: appt.id,
        customerKey: key,
        name: [text(appt.firstName), text(appt.lastName)].filter(Boolean).join(" ") || null,
        email: normalizeEmail(appt.email),
        phone: text(appt.phone),
        kind,
        therapist: text(appt.calendar),
        startsAt,
        endsAt,
        sessionNumber: kind === "therapy" && earlierTherapy ? therapyCount : null,
        onBundle: text(appt.certificate) !== null,
        nextAt: next ? appointmentTime(next) : null,
      });
    });
  }
  return sessions.sort((a, b) => a.startsAt - b.startsAt || a.id - b.id);
}

/** Not paid: past the deadline, or a late booking still in time. */
const UNPAID: ReadonlySet<PaymentStatus> = new Set(["overdue", "in_time", "held_unpaid"]);

/** Sessions that start in the next UPCOMING_HOURS. */
export function startingSoon(sessions: LiveSession[], now: number): LiveSession[] {
  return sessions.filter((s) => s.startsAt > now && s.startsAt - now <= UPCOMING_HOURS * 3_600_000);
}

/**
 * Each session starting soon, with whether it's paid. `appointments` are the
 * bookings as Acuity lists them now (their payment fields win for these
 * sessions), `stored` the clients' bookings and payments from the copies, and
 * `recent` Stripe payments read just now. Other sessions are left as they are.
 */
export function attachPayments(input: {
  sessions: LiveSession[];
  appointments: AcuityAppointment[];
  stored: { appointments: ReconAppointment[]; payments: ReconPayment[] };
  recent: ReconPayment[];
  now: number;
  therapistEmails: Map<number, string>;
}): LiveSession[] {
  const { sessions, appointments, stored, recent, now, therapistEmails } = input;
  const soonIds = new Set(startingSoon(sessions, now).map((s) => s.id));
  if (soonIds.size === 0) return sessions;

  // Referral credit and booking source only the copy knows.
  const merged = new Map<number, ReconAppointment>(stored.appointments.map((a) => [a.id, a]));
  for (const appt of appointments) {
    if (!soonIds.has(appt.id)) continue;
    const fresh = fromAcuity(appt as Parameters<typeof fromAcuity>[0]);
    if (!fresh) continue;
    const copy = merged.get(appt.id);
    merged.set(appt.id, { ...fresh, referralCredit: copy?.referralCredit ?? false, bookingSource: copy?.bookingSource ?? null });
  }
  const payments = new Map<string, ReconPayment>(stored.payments.map((p) => [p.id, p]));
  for (const p of recent) payments.set(p.id, p);

  const rows = new Map(reconcile([...merged.values()], [...payments.values()], now).map((r) => [r.id, r]));
  const calendarOf = new Map(appointments.map((a) => [a.id, a.calendarID ?? null]));

  return sessions.map((s) => {
    const row = soonIds.has(s.id) ? rows.get(s.id) : undefined;
    if (!row) return s;
    const payment: LivePayment = {
      status: row.status,
      colour: row.colour,
      paidBy: row.paidBy,
      priceCents: row.priceCents,
      check: row.check,
      note: row.note,
      labels: row.labels,
    };
    const calendarId = calendarOf.get(s.id);
    const therapistEmail = UNPAID.has(row.status) && calendarId ? therapistEmails.get(calendarId) ?? null : null;
    return { ...s, payment, therapistEmail };
  });
}
