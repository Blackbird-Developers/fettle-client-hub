// Which of a client's Acuity appointments were time with a therapist.
//
// The dashboard's "Your therapists" card, the "Book again" card, the booking
// modal's "Rebook with your previous therapist" and the /book wizard all read
// the client's appointments straight from Acuity (acuity function,
// get-appointments). That returns every booking, including the free
// consultations and care calls the care team runs. Those are not therapy, so
// they must never put a care team member forward as the client's therapist,
// count as "sessions together" or make a new client look like a returning one.

import { classifyAppointmentType } from "../../../supabase/functions/admin-customer-insights/logic.ts";

/**
 * Acuity calendars of Fettle's care team: 12862331 (Alex) and 14071650
 * (Courtney). They run the free "Let's Talk" consultations and care calls and
 * are not therapists. The type checks below already leave their calls out;
 * this list is the backstop for a new call type whose name reads like therapy,
 * as "Fettle After session care call" did. Add a calendar here when someone
 * joins the care team.
 */
export const CARE_TEAM_CALENDAR_IDS: ReadonlySet<number> = new Set([12862331, 14071650]);

/**
 * Care calls on any calendar. The shared classifier reads "Fettle After
 * session care call" as therapy because of the word "session".
 */
const CARE_CALL_TYPE = /care call/i;

/**
 * Kinds from the shared classifier that are time with a therapist: therapy
 * sessions, paid introductory calls with a therapist, and assessments and
 * psychiatry. The free consultations ("Let's Talk", "Fettle Introduction
 * Chat") are "excluded", and unrecognised names ("Talk with Alex") are
 * "unknown"; both are left out.
 */
const THERAPIST_KINDS: ReadonlySet<string> = new Set(["therapy", "intro", "assessment"]);

export interface ClientAppointment {
  type?: string | null;
  calendar?: string | null;
  calendarID?: number | string | null;
  canceled?: boolean | null;
}

/** True when the appointment was with a therapist, not the care team. */
export function isTherapistAppointment(appointment: ClientAppointment): boolean {
  if (CARE_TEAM_CALENDAR_IDS.has(Number(appointment.calendarID))) return false;
  const type = appointment.type ?? "";
  if (CARE_CALL_TYPE.test(type)) return false;
  return THERAPIST_KINDS.has(classifyAppointmentType(type));
}

/** The client's therapist appointments, past or booked, cancelled ones left out. */
export function therapistSessions<T extends ClientAppointment>(appointments: T[]): T[] {
  return appointments.filter((appointment) => !appointment.canceled && isTherapistAppointment(appointment));
}

export interface ClientTherapist {
  /** Acuity calendar ID. */
  id: number;
  name: string;
  /** Sessions with this therapist, past or booked. */
  count: number;
}

/** One entry per therapist the client has sessions with, most sessions first. */
export function clientTherapists(appointments: ClientAppointment[]): ClientTherapist[] {
  const byCalendar = new Map<number, ClientTherapist>();
  for (const appointment of therapistSessions(appointments)) {
    const id = Number(appointment.calendarID);
    if (!Number.isInteger(id) || id <= 0) continue;
    const existing = byCalendar.get(id);
    if (existing) existing.count++;
    else byCalendar.set(id, { id, name: appointment.calendar ?? "", count: 1 });
  }
  return [...byCalendar.values()].sort((a, b) => b.count - a.count);
}
