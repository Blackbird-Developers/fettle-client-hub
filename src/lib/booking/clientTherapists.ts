// Which of a client's Acuity appointments were time with a therapist.
//
// The dashboard's "Your therapists" card, the "Book again" card, the booking
// modal's "Rebook with your previous therapist" and the /book wizard all read
// the client's appointments straight from Acuity (acuity function,
// get-appointments). That returns every booking, including the free
// consultations and care calls the care team runs. Those are not therapy, so
// they must never put a care team member forward as the client's therapist,
// count as "sessions together" or make a new client look like a returning one.

import { classifyAppointment } from "../../../supabase/functions/admin-customer-insights/logic.ts";

/**
 * Acuity calendars of Fettle's care team (Alex and Courtney). The list lives
 * with the shared classifier, so the admin figures and this dashboard always
 * agree on who is care team: add a calendar there, not here.
 */
export { CARE_TEAM_CALENDAR_IDS } from "../../../supabase/functions/admin-customer-insights/logic.ts";

/**
 * Kinds from the shared classifier that are time with a therapist: therapy
 * sessions, paid introductory calls with a therapist, and assessments and
 * psychiatry. Free consultations ("Let's Talk", "Fettle Introduction Chat",
 * "Talk with Alex"), care calls and anything on a care team calendar are
 * "excluded", and unrecognised names are "unknown"; both are left out.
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
  return THERAPIST_KINDS.has(classifyAppointment(appointment));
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
