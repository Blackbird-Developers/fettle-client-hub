// "Not booked back" admin page (admin-analytics?action=not-booked): clients
// who had a paid therapy session and didn't book their next one within
// BOOK_BACK_HOURS of it (Alex, 10 Dec 2026), with their therapist, how many
// sessions they've had, and whether they're on a bundle.
//
// Definitions:
//   - Paid therapy sessions only (individual, couples, youth), as on the
//     Churn page. Cancelled sessions never count.
//   - Each client is listed once, from their latest session that has taken
//     place. Clients whose latest session is in the dates are checked.
//   - Booked back: a later session was booked before that session or within
//     BOOK_BACK_HOURS after it. If the booking time isn't known, the session
//     time is used.
//   - Not booked back: nothing booked by then. Shown as "No booking yet" when
//     there's still nothing, or "Booked later" with when they did book.
//   - Clients whose BOOK_BACK_HOURS aren't up yet are left out until they are.
//   - Bundle: "Using a bundle" when that session was paid with a bundle code,
//     "Had a bundle" when an earlier session was, otherwise "No bundle".
//   - Clients without an email can't be matched across bookings, so they're
//     left out (and counted), as on the other boards.

import { type ChurnService, therapyHistories } from "./churn.ts";
import {
  type CalendarOption,
  type CustomerHistory,
  type DateRange,
  type NumberedSession,
  MAX_RANGE_DAYS,
  daysInRange,
  isDate,
} from "./logic.ts";

export const BOOK_BACK_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

export const NOT_BOOKED_STATUSES = ["not_booked", "booked_late"] as const;
export type NotBookedStatus = (typeof NOT_BOOKED_STATUSES)[number];
export type BundleState = "using" | "had" | "none";

export interface NotBookedRow {
  customerKey: string;
  /** Their latest session (Acuity appointment id), for the name and contact details. */
  sessionId: number;
  sessionAt: number;
  service: ChurnService;
  calendarId: number | null;
  therapist: string | null;
  /** Paid therapy sessions they've had in all. */
  sessions: number;
  /** Of those, with this therapist. */
  sessionsWithTherapist: number;
  bundle: BundleState;
  status: NotBookedStatus;
  /** When they booked again, for "booked_late". */
  bookedAt: number | null;
  nextSessionAt: number | null;
}

export interface NotBookedTotals {
  /** Clients whose latest session is in the dates and whose 24 hours are up. */
  checked: number;
  bookedBack: number;
  notBooked: number;
  bookedLate: number;
  /** bookedBack ÷ checked. */
  bookBackRate: number | null;
  /** Latest session in the dates, but the 24 hours aren't up yet. */
  waiting: number;
  unverified: number;
}

export interface NotBookedReport {
  range: DateRange;
  calendarId: number | null;
  rows: NotBookedRow[];
  totals: NotBookedTotals;
  therapists: CalendarOption[];
  hours: number;
}

export interface NotBookedParams {
  range: DateRange;
  calendarId: number | null;
}

export function parseNotBookedParams(
  search: URLSearchParams,
): NotBookedParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to)
    return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > MAX_RANGE_DAYS)
    return "The date range can be at most three years";
  const calendar = search.get("calendar");
  if (calendar !== null && !/^\d+$/.test(calendar))
    return "calendar must be a calendar id";
  return { range, calendarId: calendar === null ? null : Number(calendar) };
}

const bookedAt = (s: NumberedSession) => s.createdAt ?? s.at;

export function notBookedReport(input: {
  histories: CustomerHistory[];
  calendars: CalendarOption[];
  bundleSessionIds: Set<number>;
  params: NotBookedParams;
  now: number;
}): NotBookedReport {
  const { calendars, bundleSessionIds, params, now } = input;
  const names = new Map(calendars.map((c) => [c.id, c.name]));
  const rows: NotBookedRow[] = [];
  const totals: NotBookedTotals = {
    checked: 0,
    bookedBack: 0,
    notBooked: 0,
    bookedLate: 0,
    bookBackRate: null,
    waiting: 0,
    unverified: 0,
  };
  const seen = new Map<number, string>();

  for (const h of therapyHistories(input.histories)) {
    let last = -1;
    h.sessions.forEach((s, i) => {
      if (s.at <= now) last = i;
    });
    if (last === -1) continue;
    const session = h.sessions[last];
    if (session.date < params.range.from || session.date > params.range.to)
      continue;
    // The therapist filter lists everyone with clients in the dates.
    if (session.calendarId !== null)
      seen.set(
        session.calendarId,
        names.get(session.calendarId) ?? `Calendar ${session.calendarId}`,
      );
    if (params.calendarId !== null && session.calendarId !== params.calendarId)
      continue;
    if (!h.verified) {
      totals.unverified++;
      continue;
    }
    const deadline = session.at + BOOK_BACK_HOURS * HOUR_MS;
    const later = h.sessions.slice(last + 1);
    // Booked before or within the 24 hours: fine, whether or not those are up.
    if (later.some((s) => bookedAt(s) <= deadline)) {
      if (deadline <= now) {
        totals.checked++;
        totals.bookedBack++;
      } else totals.waiting++;
      continue;
    }
    if (deadline > now) {
      totals.waiting++;
      continue;
    }
    totals.checked++;
    const next = later[0];
    const status: NotBookedStatus = next ? "booked_late" : "not_booked";
    if (next) totals.bookedLate++;
    else totals.notBooked++;
    const earlier = h.sessions.slice(0, last);
    const bundle: BundleState = bundleSessionIds.has(session.id)
      ? "using"
      : earlier.some((s) => bundleSessionIds.has(s.id))
        ? "had"
        : "none";
    rows.push({
      customerKey: h.key,
      sessionId: session.id,
      sessionAt: session.at,
      service: session.category as ChurnService,
      calendarId: session.calendarId,
      therapist:
        session.calendarId === null
          ? null
          : (names.get(session.calendarId) ?? `Calendar ${session.calendarId}`),
      sessions: last + 1,
      sessionsWithTherapist: h.sessions
        .slice(0, last + 1)
        .filter((s) => s.calendarId === session.calendarId).length,
      bundle,
      status,
      bookedAt: next ? bookedAt(next) : null,
      nextSessionAt: next ? next.at : null,
    });
  }
  totals.bookBackRate =
    totals.checked > 0 ? totals.bookedBack / totals.checked : null;
  rows.sort((a, b) =>
    a.status === b.status
      ? b.sessionAt - a.sessionAt
      : a.status === "not_booked"
        ? -1
        : 1,
  );
  return {
    range: params.range,
    calendarId: params.calendarId,
    rows,
    totals,
    therapists: [...seen]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    hours: BOOK_BACK_HOURS,
  };
}
