// Which of a client's bookings get-appointments hands back.

import { isCareTeamCalendar } from "../admin-customer-insights/logic.ts";
import { hasSessionStarted } from "../_shared/sessionTiming.ts";

interface Booking {
  datetime: string;
  calendarID?: number | string | null;
}

/**
 * The bookings to return to the caller.
 *
 * The website gets everything: it leaves the care team out itself
 * (src/lib/booking/clientTherapists.ts). The MyFettle app has its own copy of
 * the dashboard without that rule, so it took a client's free call with Alex
 * for a therapy session and offered "Book again with Alex". Until the app has
 * the rule, its calls (the ones with x-app-version) don't include care team
 * calls that have started. Calls still to come stay, so clients can see,
 * move or cancel them.
 */
export function appointmentsForCaller<T extends Booking>(
  appointments: T[],
  appVersion: string | null,
  now: Date = new Date(),
): T[] {
  if (!appVersion) return appointments;
  return appointments.filter(
    (appointment) => !(isCareTeamCalendar(appointment.calendarID) && hasSessionStarted(appointment.datetime, now)),
  );
}
