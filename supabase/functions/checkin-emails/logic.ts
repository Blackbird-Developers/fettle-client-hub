// Day-7 check-in emails (retention plan element 2): who is due one, who is
// in the hold-out, and the links in the email. Pure: no Deno or network
// imports, so Vitest covers it (logic.test.ts) and the admin can import it.
//
// Who is due a check-in:
//   - A verified client (has an email) whose latest paid therapy session
//     (individual, couples, youth) that has taken place was 7 to 9 days ago.
//     Day 7 is the plan's day; days 8 and 9 catch up after a missed run or a
//     weekend. From day 10 the client is the care team's to call instead.
//   - Nothing booked since: no later session of any kind in the session copy
//     (a free care call counts), and none in Acuity when checked live.
//   - No check-in for that session already, and none for the client in the
//     last CHECKIN_GAP_DAYS days.
//   - Not a planned ending (an Acuity label Fettle picks, set in
//     CHECKIN_PLANNED_ENDING_LABELS), not unsubscribed or bounced
//     (email_suppressions), and no staff outcome since the session that says
//     they booked, aren't continuing or are to be called later.
//
// The hold-out is 1 in 5 clients, picked from a hash of the client's key so
// a client is always in the same group. Both groups go through exactly the
// same checks, so they can be compared fairly.

import type { CustomerHistory, NumberedSession } from "../admin-analytics/logic.ts";
import { type TherapistRow, calendarIdOf, isBookable, offersService } from "../_shared/therapists.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The first day after a session a check-in can go. */
export const CHECKIN_FIRST_DAY = 7;
/** The last day: from day 10 the client is on the care team's call list. */
export const CHECKIN_LAST_DAY = 9;
/** At most one check-in per client in this many days. */
export const CHECKIN_GAP_DAYS = 30;
/** One in this many clients is in the hold-out and gets no email. */
export const HOLDOUT_ONE_IN = 5;
/** More clients due than this in one run means something is wrong: send nothing. */
export const DEFAULT_MAX_PER_RUN = 40;

export const CHECKIN_SERVICES = ["individual", "couples", "youth"] as const;
export type CheckinService = (typeof CHECKIN_SERVICES)[number];

export const CHECKIN_CHOICES = ["book", "times", "stop"] as const;
export type CheckinChoice = (typeof CHECKIN_CHOICES)[number];

export const STOP_REASONS = ["finished", "timing", "cost", "not_right_fit", "other"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export type CheckinArm = "email" | "holdout";

/** Staff outcomes (customer_followups) that mean the client is already being looked after. */
export const HANDLED_OUTCOMES = new Set(["booked", "not_continuing", "follow_up_later"]);

const SERVICE_SET = new Set<string>(CHECKIN_SERVICES);

export interface CheckinCandidate {
  customerKey: string;
  /** The session the check-in follows (Acuity appointment id). */
  sessionId: number;
  sessionAt: number;
  service: CheckinService;
  calendarId: number | null;
  /** The client's paid therapy session number for that session. */
  sessionNumber: number;
  /** Whole days since the session (7, 8 or 9). */
  days: number;
}

export interface CandidateCounts {
  /** Latest paid therapy session 7 to 9 days ago. */
  inWindow: number;
  /** Of those, something booked since in the session copy. */
  booked: number;
  /** Of those, no email to match bookings by (left out, as on the boards). */
  unverified: number;
}

/**
 * Clients whose latest paid therapy session was 7 to 9 days ago and who have
 * nothing booked since in the session copy. Oldest session first, so a
 * catch-up run reaches day-9 clients before they leave the window.
 */
export function checkinCandidates(
  histories: CustomerHistory[],
  now: number,
): { candidates: CheckinCandidate[]; counts: CandidateCounts } {
  const counts: CandidateCounts = { inWindow: 0, booked: 0, unverified: 0 };
  const candidates: CheckinCandidate[] = [];

  for (const h of histories) {
    const therapy = h.sessions.filter((s) => s.category !== null && SERVICE_SET.has(s.category));
    let anchorIndex = -1;
    for (let i = 0; i < therapy.length; i++) if (therapy[i].at <= now) anchorIndex = i;
    if (anchorIndex === -1) continue;
    const session: NumberedSession = therapy[anchorIndex];
    const anchorNumber = anchorIndex + 1;
    const days = Math.floor((now - session.at) / DAY_MS);
    if (days < CHECKIN_FIRST_DAY || days > CHECKIN_LAST_DAY) continue;

    counts.inWindow++;
    if (!h.verified) {
      counts.unverified++;
      continue;
    }
    // Anything after it, booked or held, of any kind (a free care call too).
    if (h.sessions.some((s) => s.id !== session.id && s.at > session.at)) {
      counts.booked++;
      continue;
    }
    candidates.push({
      customerKey: h.key,
      sessionId: session.id,
      sessionAt: session.at,
      service: session.category as CheckinService,
      calendarId: session.calendarId,
      sessionNumber: anchorNumber,
      days,
    });
  }

  candidates.sort((a, b) => a.sessionAt - b.sessionAt || a.sessionId - b.sessionId);
  return { candidates, counts };
}

export type SkipReason =
  | "already_done"
  | "recent_checkin"
  | "planned_ending"
  | "no_email"
  | "suppressed"
  | "staff_outcome"
  | "booked_in_acuity"
  | "session_changed"
  | "acuity_unavailable";

export interface LiveAppointment {
  id: number;
  datetime: string;
  canceled?: boolean;
}

/**
 * What Acuity says now, from the client's appointments since the session:
 * booked when anything later is there, session_changed when the session
 * itself is gone (cancelled or moved since the copy was made), else null.
 */
export function liveCheck(
  candidate: Pick<CheckinCandidate, "sessionId" | "sessionAt">,
  appointments: LiveAppointment[],
): "booked_in_acuity" | "session_changed" | null {
  const active = appointments.filter((a) => a.canceled !== true);
  if (active.some((a) => a.id !== candidate.sessionId && Date.parse(a.datetime) > candidate.sessionAt)) {
    return "booked_in_acuity";
  }
  if (!active.some((a) => a.id === candidate.sessionId)) return "session_changed";
  return null;
}

export interface SkipContext {
  /** Sessions that already have a check-in row. */
  doneSessions: Set<number>;
  /** Clients with a check-in created in the last CHECKIN_GAP_DAYS days. */
  recentClients: Set<string>;
  /** The session's Acuity label names. */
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

/** Why a candidate gets nothing, or null when they're due a check-in. */
export function skipReason(candidate: CheckinCandidate, ctx: SkipContext): SkipReason | null {
  if (ctx.doneSessions.has(candidate.sessionId)) return "already_done";
  if (ctx.recentClients.has(candidate.customerKey)) return "recent_checkin";
  const labels = ctx.labels.get(candidate.sessionId) ?? [];
  if (labels.some((name) => ctx.plannedEndingLabels.has(name.trim().toLowerCase()))) return "planned_ending";
  const email = ctx.emails.get(candidate.sessionId) ?? null;
  if (!email) return "no_email";
  if (ctx.suppressed.has(email)) return "suppressed";
  const outcomes = ctx.outcomes.get(candidate.customerKey) ?? [];
  if (outcomes.some((o) => o.at > candidate.sessionAt && HANDLED_OUTCOMES.has(o.outcome))) return "staff_outcome";
  return null;
}

/** "Finished, Planned ending" → {"finished", "planned ending"}. Empty means no label is used yet. */
export function parseLabelList(value: string | null | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Label names from acuity_appointments.labels ([{ id, name }]). */
export function labelNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((label) => (label && typeof label === "object" ? (label as { name?: unknown }).name : null))
    .filter((name): name is string => typeof name === "string" && name.trim() !== "");
}

/** The run's cap from CHECKIN_MAX_PER_RUN, or the default. */
export function maxPerRun(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 500 ? n : DEFAULT_MAX_PER_RUN;
}

const HOLDOUT_SALT = "fettle-checkin-holdout-v1|";

/**
 * The client's group. A hash of their key, so the same client is always in
 * the same group, and nobody can choose theirs.
 */
export async function checkinArm(customerKey: string): Promise<CheckinArm> {
  const bytes = new TextEncoder().encode(HOLDOUT_SALT + customerKey);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const n = ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
  return n % HOLDOUT_ONE_IN === 0 ? "holdout" : "email";
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random token for one check-in's links: 24 bytes, 32 characters. */
export function newCheckinToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

export function isCheckinToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value);
}

export function isCheckinChoice(value: unknown): value is CheckinChoice {
  return typeof value === "string" && (CHECKIN_CHOICES as readonly string[]).includes(value);
}

export function isStopReason(value: unknown): value is StopReason {
  return typeof value === "string" && (STOP_REASONS as readonly string[]).includes(value);
}

export function isCheckinService(value: unknown): value is CheckinService {
  return typeof value === "string" && SERVICE_SET.has(value);
}

/**
 * "calendarId:service" for every therapist who can be booked online for that
 * service today, from fettleschema.therapists_duplicate. A therapist who has
 * left or isn't taking clients gets no "Book with" button.
 */
export function bookableKeys(rows: TherapistRow[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    const calendarId = calendarIdOf(row);
    if (calendarId === null || !isBookable(row)) continue;
    for (const service of CHECKIN_SERVICES) if (offersService(row, service)) keys.add(`${calendarId}:${service}`);
  }
  return keys;
}

export const HUB_URL = "https://my.fettle.ie";

export interface CheckinLinks {
  /** Book again with the same therapist; null when they can't be booked online. */
  book: string | null;
  times: string;
  stop: string;
}

/**
 * The email's links. Each goes to the hub's /check-in page, which records the
 * choice and opens booking (or asks why, for stop). The therapist and service
 * ride along so the page can open booking even if recording fails.
 */
export function checkinLinks(
  token: string,
  input: { calendarId: number | null; service: CheckinService; therapistBookable: boolean },
): CheckinLinks {
  const link = (choice: CheckinChoice, extra: Record<string, string> = {}) =>
    `${HUB_URL}/check-in?${new URLSearchParams({ t: token, c: choice, ...extra })}`;
  const canBook = input.therapistBookable && input.calendarId !== null;
  return {
    book: canBook ? link("book", { therapist: String(input.calendarId), service: input.service }) : null,
    times: link("times", { service: input.service }),
    stop: link("stop", { service: input.service }),
  };
}

/**
 * Where /check-in sends the client for book and times: the hub's booking
 * wizard, with the therapist chosen for book. Anything unexpected falls back
 * to the plain wizard.
 */
export function bookingTarget(
  choice: CheckinChoice,
  therapist: string | null,
  service: string | null,
): string {
  const params = new URLSearchParams();
  if (choice === "book" && therapist && /^\d{1,12}$/.test(therapist)) params.set("therapist", therapist);
  if (isCheckinService(service)) params.set("service", service);
  const query = params.toString();
  return query ? `/book?${query}` : "/book";
}

export interface RunSummary {
  live: boolean;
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
  sessions: { sessionId: number; arm: CheckinArm; days: number; sessionNumber: number }[];
}

export function emptySummary(live: boolean): RunSummary {
  return {
    live,
    candidates: 0,
    counts: { inWindow: 0, booked: 0, unverified: 0 },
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
