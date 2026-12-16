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
}

export interface LiveSessionsResponse {
  generatedAt: string;
  sessions: LiveSession[];
  /** Days Acuity couldn't list in full; next bookings may be missing. */
  incompleteDates: string[];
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
