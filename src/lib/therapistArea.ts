// Therapist area helpers: date ranges, grouping and the Join call window.
// All dates are in Dublin time, which is what therapists and clients book in.
import { normaliseEmail } from "../../supabase/functions/admin-therapist-access/logic.ts";
import type { TherapistSession } from "../../supabase/functions/therapist-portal/logic.ts";
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_TEXT,
  MARK_WITHIN_DAYS,
  type AttendanceStatus,
  attendanceBlocked,
  isAttendanceLabel,
} from "../../supabase/functions/therapist-portal/attendance.ts";

export type { ClientHistoryResponse, ScheduleResponse, TherapistSession } from "../../supabase/functions/therapist-portal/logic.ts";
export type {
  AttendanceStatus,
  CommentsResponse,
  SessionAttendance,
  TherapistComment,
} from "../../supabase/functions/therapist-portal/attendance.ts";
export { ATTENDANCE_TEXT, COMMENT_MAX } from "../../supabase/functions/therapist-portal/attendance.ts";

/**
 * The addresses in an Acuity calendar's email field. Acuity lets it hold
 * several, separated by commas (for example a personal, a work and a shared
 * inbox), and only one of them can be the therapist's sign-in.
 */
export function acuityCalendarEmails(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const emails = raw
    .split(/[\s,;]+/)
    .map((part) => normaliseEmail(part))
    .filter((email): email is string => email !== null);
  return [...new Set(emails)];
}

export const DUBLIN_TZ = "Europe/Dublin";
export type TherapistTab = "today" | "upcoming" | "past";

/** How far ahead Upcoming looks, and how far back Past looks. */
export const UPCOMING_DAYS = 28;
export const PAST_DAYS = 30;
/** Used when Acuity gives no length. */
export const DEFAULT_SESSION_MINUTES = 50;
/** Join call opens this long before the start... */
export const JOIN_OPENS_MINUTES = 15;
/** ...and stays open this long after the planned end. */
export const JOIN_CLOSES_MINUTES = 30;

const MINUTE = 60_000;

/** YYYY-MM-DD in Dublin time. */
export function dublinDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DUBLIN_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The dates to ask the server for on each tab. */
export function rangeFor(tab: TherapistTab, now: number): { from: string; to: string } {
  const today = dublinDate(now);
  if (tab === "today") return { from: today, to: today };
  if (tab === "upcoming") return { from: addDays(today, 1), to: addDays(today, UPCOMING_DAYS) };
  return { from: addDays(today, -PAST_DAYS), to: today };
}

export function sessionStart(session: Pick<TherapistSession, "start">): number {
  return Date.parse(session.start);
}

export function sessionEnd(session: Pick<TherapistSession, "start" | "durationMinutes">): number {
  return sessionStart(session) + (session.durationMinutes ?? DEFAULT_SESSION_MINUTES) * MINUTE;
}

/** The sessions a tab lists: Today and Upcoming soonest first, Past newest first. */
export function sessionsForTab(sessions: TherapistSession[], tab: TherapistTab, now: number): TherapistSession[] {
  if (tab === "past") {
    return sessions.filter((s) => sessionEnd(s) <= now).sort((a, b) => sessionStart(b) - sessionStart(a));
  }
  return [...sessions].sort((a, b) => sessionStart(a) - sessionStart(b));
}

export type JoinState = "cancelled" | "no_link" | "too_early" | "open" | "ended";

export function joinState(session: TherapistSession, now: number): JoinState {
  if (session.canceled) return "cancelled";
  if (!session.joinUrl) return "no_link";
  if (now < sessionStart(session) - JOIN_OPENS_MINUTES * MINUTE) return "too_early";
  if (now > sessionEnd(session) + JOIN_CLOSES_MINUTES * MINUTE) return "ended";
  return "open";
}

export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IE", { timeZone: DUBLIN_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.parse(iso));
}

/** "Monday 14 December", or "Today" / "Tomorrow" / "Yesterday". */
export function dayLabel(date: string, now: number): string {
  const today = dublinDate(now);
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  const parts = new Intl.DateTimeFormat("en-IE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).formatToParts(
    Date.parse(`${date}T12:00:00Z`),
  );
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}

/** "Mon 14 Dec, 10:00" in Dublin time. */
export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IE", {
    timeZone: DUBLIN_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(Date.parse(iso));
}

export interface DayGroup {
  date: string;
  label: string;
  sessions: TherapistSession[];
}

/** Groups sessions by Dublin date, keeping their order. */
export function groupByDay(sessions: TherapistSession[], now: number): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const session of sessions) {
    const date = dublinDate(sessionStart(session));
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.sessions.push(session);
    else groups.push({ date, label: dayLabel(date, now), sessions: [session] });
  }
  return groups;
}

export function sessionNumberLabel(n: number): string {
  return n <= 1 ? "First session" : `Session ${n} together`;
}

/** The care team's labels other than attendance ones, which show as the attendance badge. */
export function otherLabels(labels: string[]): string[] {
  return labels.filter((label) => !isAttendanceLabel(label));
}

/** A finished session nobody has marked yet (and that can still be marked). */
export function needsAttendance(session: TherapistSession, now: number): boolean {
  return (
    !session.canceled &&
    !session.attendance &&
    sessionEnd(session) <= now &&
    now - sessionStart(session) <= MARK_WITHIN_DAYS * 86_400_000
  );
}

export interface AttendanceOption {
  status: AttendanceStatus;
  label: string;
  /** Why it can't be chosen now, or null. */
  blocked: string | null;
}

/** The three attendance choices for a session, with the server's own timing rule. */
export function attendanceOptions(session: TherapistSession, now: number): AttendanceOption[] {
  return ATTENDANCE_STATUSES.map((status) => ({
    status,
    label: ATTENDANCE_TEXT[status],
    blocked: attendanceBlocked(status, { startMs: sessionStart(session), nowMs: now, canceled: session.canceled }),
  }));
}
