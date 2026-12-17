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

import {
  type CheckinArm,
  type CheckinChoice,
  type StopReason,
  CHECKIN_CHOICES,
  STOP_REASONS,
  isCheckinChoice,
  isStopReason,
} from "../checkin-emails/logic.ts";
import { type ChurnService, therapyHistories } from "./churn.ts";
import {
  type CalendarOption,
  type CustomerHistory,
  type DateRange,
  type NumberedSession,
  MAX_RANGE_DAYS,
  daysInRange,
  dublinDate,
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

// ---------------------------------------------------------------------------
// Day-7 check-ins (checkin_emails, see ../checkin-emails)
// ---------------------------------------------------------------------------

/** Days after a check-in in which a booking counts towards its group's rate. */
export const CHECKIN_OUTCOME_DAYS = 30;
const DAY_MS = 24 * HOUR_MS;

export type CheckinStatus = "claimed" | "sent" | "failed" | "held_out";
const CHECKIN_STATUSES = new Set<string>(["claimed", "sent", "failed", "held_out"]);

/** A checkin_emails row, as admin-analytics reads it. */
export interface CheckinRecord {
  sessionId: number;
  customerKey: string;
  calendarId: number | null;
  arm: CheckinArm;
  status: CheckinStatus;
  createdAt: number;
  sentAt: number | null;
  choice: CheckinChoice | null;
  reason: StopReason | null;
}

/** What the page shows for one client's check-in. */
export interface NotBookedCheckin {
  arm: CheckinArm;
  status: CheckinStatus;
  /** When it was sent, or when the client was held out (ms). */
  at: number;
  choice: CheckinChoice | null;
  reason: StopReason | null;
}

export interface CheckinGroupTotals {
  clients: number;
  /** Booked a paid therapy session within CHECKIN_OUTCOME_DAYS of the check-in. */
  booked: number;
  /** booked ÷ clients; "so far" while some are still waiting. */
  rate: number | null;
  /** Not booked yet and their CHECKIN_OUTCOME_DAYS aren't up. */
  waiting: number;
}

export interface CheckinSummary {
  /** Check-ins created in the dates. */
  email: CheckinGroupTotals;
  holdout: CheckinGroupTotals;
  /** Emails Resend refused (not in the email group's figures). */
  failed: number;
  choices: Record<CheckinChoice, number>;
  reasons: Record<StopReason, number>;
  outcomeDays: number;
}

const msOf = (value: unknown): number | null => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** Reads checkin_emails rows, skipping malformed ones. */
export function parseCheckinRows(raw: unknown): CheckinRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: CheckinRecord[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const createdAt = msOf(r.created_at);
    const sessionId = Number(r.session_id);
    if (
      !Number.isFinite(sessionId) ||
      typeof r.customer_key !== "string" ||
      (r.arm !== "email" && r.arm !== "holdout") ||
      typeof r.status !== "string" ||
      !CHECKIN_STATUSES.has(r.status) ||
      createdAt === null
    )
      continue;
    const calendarId = Number(r.calendar_id);
    out.push({
      sessionId,
      customerKey: r.customer_key,
      calendarId: r.calendar_id === null || !Number.isFinite(calendarId) ? null : calendarId,
      arm: r.arm,
      status: r.status as CheckinStatus,
      createdAt,
      sentAt: msOf(r.sent_at),
      choice: isCheckinChoice(r.choice) ? r.choice : null,
      reason: isStopReason(r.reason) ? r.reason : null,
    });
  }
  return out;
}

/** The page's view of one check-in. */
export function checkinView(record: CheckinRecord): NotBookedCheckin {
  return {
    arm: record.arm,
    status: record.status,
    at: record.sentAt ?? record.createdAt,
    choice: record.choice,
    reason: record.reason,
  };
}

/**
 * The two groups side by side for check-ins created in the dates (and for
 * the therapist, when one is picked): how many booked a paid therapy session
 * within CHECKIN_OUTCOME_DAYS. Null when there are none, so the page can
 * leave the card out.
 */
export function checkinSummary(input: {
  records: CheckinRecord[];
  histories: CustomerHistory[];
  range: DateRange;
  calendarId: number | null;
  now: number;
}): CheckinSummary | null {
  const inRange = input.records.filter((r) => {
    if (input.calendarId !== null && r.calendarId !== input.calendarId) return false;
    const date = dublinDate(r.createdAt);
    return date >= input.range.from && date <= input.range.to;
  });
  if (inRange.length === 0) return null;

  const byKey = new Map(therapyHistories(input.histories).map((h) => [h.key, h.sessions]));
  const group = (): CheckinGroupTotals => ({ clients: 0, booked: 0, rate: null, waiting: 0 });
  const summary: CheckinSummary = {
    email: group(),
    holdout: group(),
    failed: 0,
    choices: Object.fromEntries(CHECKIN_CHOICES.map((c) => [c, 0])) as Record<CheckinChoice, number>,
    reasons: Object.fromEntries(STOP_REASONS.map((r) => [r, 0])) as Record<StopReason, number>,
    outcomeDays: CHECKIN_OUTCOME_DAYS,
  };

  for (const r of inRange) {
    if (r.status === "failed") {
      summary.failed++;
      continue;
    }
    if (r.status === "claimed") continue;
    const totals = r.arm === "email" ? summary.email : summary.holdout;
    totals.clients++;
    if (r.choice) summary.choices[r.choice]++;
    if (r.reason) summary.reasons[r.reason]++;

    const sessions = byKey.get(r.customerKey) ?? [];
    const anchor = sessions.find((s) => s.id === r.sessionId);
    const deadline = r.createdAt + CHECKIN_OUTCOME_DAYS * DAY_MS;
    const booked = sessions.some(
      (s) => s.id !== r.sessionId && s.at > (anchor?.at ?? r.createdAt) && bookedAt(s) <= deadline,
    );
    if (booked) totals.booked++;
    else if (deadline > input.now) totals.waiting++;
  }
  for (const totals of [summary.email, summary.holdout]) {
    totals.rate = totals.clients > 0 ? totals.booked / totals.clients : null;
  }
  return summary;
}
