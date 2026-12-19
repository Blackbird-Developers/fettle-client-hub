// First-session emails (retention plan element 1): who is due one, which of
// their therapist's free times to offer, and the links in the email. Pure: no
// Deno or network imports, so Vitest covers it (logic.test.ts) and the admin
// can import it.
//
// Who is due one:
//   - A verified client (has an email) whose first paid therapy session
//     (individual, couples or youth) ended between FIRST_MINUTES_AFTER_END
//     minutes and LAST_HOURS_AFTER_END hours ago. Emails go out only from
//     SEND_FROM_HOUR to SEND_UNTIL_HOUR Irish time, so a late-evening session
//     is followed up the next morning.
//   - Nothing booked since: no later session of any kind in the session copy,
//     and none in Acuity when checked live.
//   - The session still stands in Acuity (not cancelled or moved) and isn't
//     marked as a no-show or a planned ending.
//   - Not unsubscribed or bounced (email_suppressions), and no staff outcome
//     since the session that says they booked, aren't continuing or are to be
//     called later.
//   - Their therapist can still be booked online for that service, and has a
//     free time in the next DAYS_AHEAD days.
//
// The hold-out is the same 1 in 5 clients as the day-7 check-in (the same
// hash), so one group of clients gets none of the retention emails and the
// effect of both can be measured against it.

import type { CustomerHistory } from "../admin-analytics/logic.ts";
import {
  CHECKIN_SERVICES,
  type CheckinService,
  DAY_MS,
  HANDLED_OUTCOMES,
  HUB_URL,
  type LiveAppointment,
  liveCheck,
} from "../checkin-emails/logic.ts";

export { checkinArm as firstSessionArm, labelNames, parseLabelList } from "../checkin-emails/logic.ts";
export type { CheckinArm as FirstSessionArm } from "../checkin-emails/logic.ts";
export { DAY_MS, HUB_URL };

export type FirstSessionService = CheckinService;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** How long each kind of session lasts (as in the booking wizard). */
export const SESSION_MINUTES: Record<FirstSessionService, number> = { individual: 50, couples: 60, youth: 60 };
/** Wait this long after a session ends, so it has really finished. */
export const FIRST_MINUTES_AFTER_END = 10;
/** After this long the moment has passed: the day-7 check-in follows instead. */
export const LAST_HOURS_AFTER_END = 16;
/** Emails go out from this hour, Irish time... */
export const SEND_FROM_HOUR = 8;
/** ...until this hour (not included). */
export const SEND_UNTIL_HOUR = 21;
/** Offer times from this long after the email... */
export const MIN_HOURS_AHEAD = 12;
/** ...up to this many days ahead. */
export const DAYS_AHEAD = 14;
/** At most this many times in the email, "same time next week" included. */
export const MAX_TIMES = 6;
/** Days whose times are looked up in Acuity, besides the day a week after the session. */
export const MAX_DAYS_LOOKED_UP = 5;
/** More clients due than this in one run means something is wrong: send nothing. */
export const DEFAULT_MAX_PER_RUN = 25;
/** Acuity labels that mean the client didn't attend, lowercased. */
export const NO_SHOW_LABELS = new Set(["no show", "no-show", "noshow", "did not attend"]);

const SERVICE_SET = new Set<string>(CHECKIN_SERVICES);
const DUBLIN_TZ = "Europe/Dublin";

export interface FirstSessionCandidate {
  customerKey: string;
  /** The first session (Acuity appointment id). */
  sessionId: number;
  sessionAt: number;
  service: FirstSessionService;
  calendarId: number | null;
  /** Minutes since the session ended. */
  minutesSinceEnd: number;
}

export interface CandidateCounts {
  /** First paid therapy sessions that ended inside the window. */
  ended: number;
  /** Of those, something booked since in the session copy. */
  booked: number;
  /** Of those, no email to match bookings by (left out, as on the boards). */
  unverified: number;
}

/** When a session ends (ms). */
export function sessionEnd(at: number, service: FirstSessionService): number {
  return at + SESSION_MINUTES[service] * MINUTE_MS;
}

/**
 * Clients whose first paid therapy session ended inside the window and who
 * have nothing booked since in the session copy. Earliest session first.
 */
export function firstSessionCandidates(
  histories: CustomerHistory[],
  now: number,
): { candidates: FirstSessionCandidate[]; counts: CandidateCounts } {
  const counts: CandidateCounts = { ended: 0, booked: 0, unverified: 0 };
  const candidates: FirstSessionCandidate[] = [];

  for (const h of histories) {
    const first = h.sessions.find((s) => s.category !== null && SERVICE_SET.has(s.category));
    if (!first) continue;
    const service = first.category as FirstSessionService;
    const sinceEnd = now - sessionEnd(first.at, service);
    if (sinceEnd < FIRST_MINUTES_AFTER_END * MINUTE_MS || sinceEnd > LAST_HOURS_AFTER_END * HOUR_MS) continue;

    counts.ended++;
    if (!h.verified) {
      counts.unverified++;
      continue;
    }
    // Anything after it, booked or held, of any kind (a free care call too).
    if (h.sessions.some((s) => s.id !== first.id && s.at > first.at)) {
      counts.booked++;
      continue;
    }
    candidates.push({
      customerKey: h.key,
      sessionId: first.id,
      sessionAt: first.at,
      service,
      calendarId: first.calendarId,
      minutesSinceEnd: Math.floor(sinceEnd / MINUTE_MS),
    });
  }

  candidates.sort((a, b) => a.sessionAt - b.sessionAt || a.sessionId - b.sessionId);
  return { candidates, counts };
}

const hourFormat = new Intl.DateTimeFormat("en-GB", { timeZone: DUBLIN_TZ, hour: "2-digit", hourCycle: "h23" });

/** True from SEND_FROM_HOUR to SEND_UNTIL_HOUR, Irish time. */
export function withinSendingHours(now: number): boolean {
  const hour = parseInt(hourFormat.format(new Date(now)), 10) % 24;
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export type SkipReason =
  | "already_done"
  | "planned_ending"
  | "no_show"
  | "no_email"
  | "suppressed"
  | "staff_outcome"
  | "therapist_unavailable"
  | "booked_in_acuity"
  | "session_changed"
  | "acuity_unavailable"
  | "no_times";

export interface SkipContext {
  /** Sessions that already have a row (sent, held out or failed). */
  doneSessions: Set<number>;
  /** The session's Acuity label names, from the copy. */
  labels: Map<number, string[]>;
  /** Planned-ending label names, lowercased (CHECKIN_PLANNED_ENDING_LABELS). */
  plannedEndingLabels: Set<string>;
  /** The session's email address, lowercased; null when there isn't one. */
  emails: Map<number, string | null>;
  /** Suppressed addresses, lowercased. */
  suppressed: Set<string>;
  /** Each client's staff outcomes: what and when (ms). */
  outcomes: Map<string, { outcome: string; at: number }[]>;
}

/** Whether any label marks a no-show or a planned ending. */
export function labelSkip(labels: string[], plannedEndingLabels: Set<string>): "no_show" | "planned_ending" | null {
  const names = labels.map((name) => name.trim().toLowerCase());
  if (names.some((name) => NO_SHOW_LABELS.has(name))) return "no_show";
  if (names.some((name) => plannedEndingLabels.has(name))) return "planned_ending";
  return null;
}

/** Why a candidate gets nothing (before asking Acuity), or null when they're still due one. */
export function skipReason(candidate: FirstSessionCandidate, ctx: SkipContext): SkipReason | null {
  if (ctx.doneSessions.has(candidate.sessionId)) return "already_done";
  const labelled = labelSkip(ctx.labels.get(candidate.sessionId) ?? [], ctx.plannedEndingLabels);
  if (labelled) return labelled;
  const email = ctx.emails.get(candidate.sessionId) ?? null;
  if (!email) return "no_email";
  if (ctx.suppressed.has(email)) return "suppressed";
  const outcomes = ctx.outcomes.get(candidate.customerKey) ?? [];
  if (outcomes.some((o) => o.at > candidate.sessionAt && HANDLED_OUTCOMES.has(o.outcome))) return "staff_outcome";
  return null;
}

/** A client's appointment as Acuity says now, with its label names. */
export interface LiveSession extends LiveAppointment {
  labels: string[];
}

/**
 * What Acuity says now: booked when anything later is there; session_changed
 * when the session is cancelled or has moved since the copy was made; a
 * no-show or planned-ending label on it; else null.
 */
export function liveSkip(
  candidate: Pick<FirstSessionCandidate, "sessionId" | "sessionAt">,
  appointments: LiveSession[],
  plannedEndingLabels: Set<string>,
): SkipReason | null {
  const checked = liveCheck(candidate, appointments);
  if (checked) return checked;
  const session = appointments.find((a) => a.id === candidate.sessionId && a.canceled !== true);
  const at = session ? parseAcuityTime(session.datetime) : NaN;
  if (!session || !Number.isFinite(at) || Math.abs(at - candidate.sessionAt) > 5 * MINUTE_MS) return "session_changed";
  return labelSkip(session.labels, plannedEndingLabels);
}

/** The run's cap from FIRST_SESSION_MAX_PER_RUN, or the default. */
export function maxPerRun(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 500 ? n : DEFAULT_MAX_PER_RUN;
}

// ---- Free times ----

/** Parses Acuity times, whose offset has no colon ("+0100"). NaN when unreadable. */
export function parseAcuityTime(iso: string): number {
  return Date.parse(String(iso).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

const partsFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: DUBLIN_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Irish date ("2026-12-24") and clock time ("18:00") of an instant. */
export function dublinParts(ms: number): { date: string; clock: string } {
  const parts = Object.fromEntries(partsFormat.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, clock: `${hour}:${parts.minute}` };
}

/** "2026-12-24" plus some days, as a date key. */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

/** The months ("2026-12") the offered times can fall in. */
export function monthsToLookUp(now: number): string[] {
  const from = dublinParts(now + MIN_HOURS_AHEAD * HOUR_MS).date.slice(0, 7);
  const to = dublinParts(now + DAYS_AHEAD * DAY_MS).date.slice(0, 7);
  return from === to ? [from] : [from, to];
}

/** The day a week after the session, Irish time. */
export function weekLaterDate(sessionAt: number): string {
  return addDaysToKey(dublinParts(sessionAt).date, 7);
}

/**
 * Which open days to ask Acuity for times on: the first MAX_DAYS_LOOKED_UP
 * inside the range, plus the day a week after the session if it's open.
 */
export function daysToLookUp(openDates: string[], sessionAt: number, now: number): string[] {
  const first = dublinParts(now + MIN_HOURS_AHEAD * HOUR_MS).date;
  const last = dublinParts(now + DAYS_AHEAD * DAY_MS).date;
  const inRange = [...new Set(openDates)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= first && d <= last).sort();
  const days = inRange.slice(0, MAX_DAYS_LOOKED_UP);
  const weekLater = weekLaterDate(sessionAt);
  if (inRange.includes(weekLater) && !days.includes(weekLater)) days.push(weekLater);
  return days;
}

export interface OfferedTimes {
  /** The same weekday and time as the first session, a week on, if free. */
  sameTimeNextWeek: string | null;
  /** Other times, soonest first: the first and last free time of each day. */
  others: string[];
}

/**
 * The times to offer, as Acuity's own strings (the booking page matches
 * them exactly). Only times from MIN_HOURS_AHEAD hours to DAYS_AHEAD days
 * ahead; "same time next week" first, then the first and last time of each
 * day (a daytime and an evening choice), up to MAX_TIMES in all.
 */
export function offeredTimes(sessionAt: number, slots: string[], now: number): OfferedTimes {
  const earliest = now + MIN_HOURS_AHEAD * HOUR_MS;
  const latest = now + DAYS_AHEAD * DAY_MS;
  const seen = new Set<number>();
  const valid = slots
    .map((slot) => ({ slot, at: parseAcuityTime(slot) }))
    .filter(({ at }) => Number.isFinite(at) && at >= earliest && at <= latest)
    .sort((a, b) => a.at - b.at)
    .filter(({ at }) => (seen.has(at) ? false : (seen.add(at), true)));

  const session = dublinParts(sessionAt);
  const weekLater = weekLaterDate(sessionAt);
  const same = valid.find(({ at }) => {
    const p = dublinParts(at);
    return p.date === weekLater && p.clock === session.clock;
  });

  const byDay = new Map<string, { slot: string; at: number }[]>();
  for (const v of valid) {
    if (same && v.at === same.at) continue;
    const day = dublinParts(v.at).date;
    const list = byDay.get(day) ?? [];
    list.push(v);
    byDay.set(day, list);
  }
  const room = MAX_TIMES - (same ? 1 : 0);
  const others: { slot: string; at: number }[] = [];
  for (const day of [...byDay.keys()].sort()) {
    const list = byDay.get(day)!;
    const picks = list.length > 1 ? [list[0], list[list.length - 1]] : [list[0]];
    for (const pick of picks) if (others.length < room) others.push(pick);
    if (others.length >= room) break;
  }
  others.sort((a, b) => a.at - b.at);
  return { sameTimeNextWeek: same ? same.slot : null, others: others.map((o) => o.slot) };
}

// ---- Links ----

/**
 * Campaign tags on every link in the email. The booking page keeps them for
 * the visit and the booking funnel stores them with the finished booking, so
 * Admin > Email can count bookings made through the email's own links
 * (admin-hub-emails/firstSession.ts). utm_content says which link: a time, or
 * all times.
 */
export const FIRST_SESSION_CAMPAIGN = "first_session";
const LINK_TAGS = { utm_source: "email", utm_medium: "email", utm_campaign: FIRST_SESSION_CAMPAIGN } as const;

/** Opens the booking page on the time step with this time chosen. */
export function slotLink(calendarId: number, service: FirstSessionService, slot: string): string {
  const params = { therapist: String(calendarId), service, slot, step: "slot", ...LINK_TAGS, utm_content: "time" };
  return `${HUB_URL}/book?${new URLSearchParams(params)}`;
}

/** All of the therapist's times on the booking page. */
export function allTimesLink(calendarId: number, service: FirstSessionService): string {
  const params = { therapist: String(calendarId), service, ...LINK_TAGS, utm_content: "all_times" };
  return `${HUB_URL}/book?${new URLSearchParams(params)}`;
}

// ---- Run summary ----

export interface RunSummary {
  live: boolean;
  /** Outside sending hours: nothing was checked. */
  quiet: boolean;
  candidates: number;
  counts: CandidateCounts;
  skipped: Partial<Record<SkipReason, number>>;
  due: number;
  email: number;
  holdout: number;
  sent: number;
  failed: number;
  /** More due than the cap: nothing was sent. */
  overCap: boolean;
  /** Acuity ids and groups of the sessions due, for checking a dry run. Never names or addresses. */
  sessions: {
    sessionId: number;
    arm: "email" | "holdout";
    minutesSinceEnd: number;
    times: number;
    sameTimeNextWeek: boolean;
  }[];
}

export function emptySummary(live: boolean): RunSummary {
  return {
    live,
    quiet: false,
    candidates: 0,
    counts: { ended: 0, booked: 0, unverified: 0 },
    skipped: {},
    due: 0,
    email: 0,
    holdout: 0,
    sent: 0,
    failed: 0,
    overCap: false,
    sessions: [],
  };
}
