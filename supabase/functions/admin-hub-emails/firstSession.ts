// Bookings after the first-session email, for Admin > Email ("After a first
// session"). Pure: no Deno or network imports, so Vitest covers it
// (firstSession.test.ts) and the page can import its types. index.ts reads
// the rows ({ action: "first_session" }).
//
// For the first-session emails in the chosen dates (first_session_emails,
// see ../first-session-emails):
//   - Booked again: of the clients the email went to, how many booked a paid
//     therapy session after their first one, within OUTCOME_DAYS of the email.
//     Any way of booking counts (the hub, the website, the care team).
//     Cancelled bookings don't count. This is the same rule as the day-7
//     check-in on the Not booked back page.
//   - Through the email's links: of those, how many booked on a visit that
//     came from one of the email's links. The links carry campaign tags
//     (FIRST_SESSION_CAMPAIGN) that the booking funnel stores with the
//     finished booking, matched here by the booking's Acuity id. Emails sent
//     before the tags were added (LINKS_TAGGED_FROM) can't be counted this
//     way, and a booking whose funnel events were blocked by the browser
//     isn't seen either.
//   - Same therapist: of those who booked again, how many with the therapist
//     from their first session (the email offers that therapist's times).
//   - Without the email: the same "booked again" rule for the 1 in 5 clients
//     held out, who got no email. The gap between the two groups is what the
//     email caused; on its own, "booked again" includes people who would have
//     booked anyway.
//
// PRIVACY: counts only leave this module; no key, name or time.

import { therapyHistories } from "../admin-analytics/churn.ts";
import type { CustomerHistory } from "../admin-analytics/logic.ts";

/** Days after the email in which a booking counts. */
export const OUTCOME_DAYS = 30;
/** Dublin date the email's links were first sent with campaign tags. */
export const LINKS_TAGGED_FROM = "2026-12-19";
/** Below this many clients per group, the gap between the groups means little. */
export const MIN_TO_COMPARE = 30;

const DAY_MS = 86_400_000;

export type FirstSessionArm = "email" | "holdout";
export type FirstSessionStatus = "claimed" | "sent" | "failed" | "held_out";
const STATUSES = new Set<string>(["claimed", "sent", "failed", "held_out"]);

/** A first_session_emails row, as admin-hub-emails reads it. */
export interface FirstSessionRecord {
  /** The first session's Acuity id. */
  sessionId: number;
  customerKey: string;
  calendarId: number | null;
  arm: FirstSessionArm;
  status: FirstSessionStatus;
  /** When the email was sent, or the client held out (ms). */
  createdAt: number;
}

export interface FirstSessionGroup {
  /** Clients in the dates (sent, or held out). */
  clients: number;
  /** Booked a paid therapy session within OUTCOME_DAYS. */
  booked: number;
  /** Not booked yet, and their OUTCOME_DAYS aren't up. */
  waiting: number;
}

export interface FirstSessionBookings {
  email: FirstSessionGroup & {
    /** Of booked: through the email's own links. */
    viaLinks: number;
    /** Of booked: with the therapist from their first session. */
    sameTherapist: number;
    /** Clients sent an email before LINKS_TAGGED_FROM (links can't be traced). */
    untagged: number;
  };
  /** The 1 in 5 who got no email. */
  holdout: FirstSessionGroup;
  /** Emails Resend refused (in neither group). */
  failed: number;
  outcomeDays: number;
  linksTaggedFrom: string;
  minToCompare: number;
  /** Bookings count up to here: the session copy's last refresh (ISO), or null. */
  dataAsOf: string | null;
}

const msOf = (value: unknown): number | null => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** Reads first_session_emails rows, skipping malformed ones. */
export function parseFirstSessionRows(raw: unknown): FirstSessionRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: FirstSessionRecord[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const sessionId = Number(r.session_id);
    const createdAt = msOf(r.created_at);
    if (
      r.session_id === null ||
      !Number.isFinite(sessionId) ||
      typeof r.customer_key !== "string" ||
      (r.arm !== "email" && r.arm !== "holdout") ||
      typeof r.status !== "string" ||
      !STATUSES.has(r.status) ||
      createdAt === null
    )
      continue;
    const calendarId = Number(r.calendar_id);
    out.push({
      sessionId,
      customerKey: r.customer_key,
      calendarId: r.calendar_id === null || r.calendar_id === undefined || !Number.isFinite(calendarId) ? null : calendarId,
      arm: r.arm,
      status: r.status as FirstSessionStatus,
      createdAt,
    });
  }
  return out;
}

/** Acuity ids of finished bookings whose visit came through the email's links. */
export function taggedBookingIds(raw: unknown): Set<number> {
  const ids = new Set<number>();
  if (!Array.isArray(raw)) return ids;
  for (const row of raw) {
    const id = Number((row as Record<string, unknown> | null)?.booking_id);
    if (Number.isInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

/** The Dublin date of a moment, as YYYY-MM-DD. */
const dublinDate = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin" }).format(new Date(ms));

const emptyGroup = (): FirstSessionGroup => ({ clients: 0, booked: 0, waiting: 0 });

/**
 * The figures for emails sent (or clients held out) from `from` up to `to`
 * (ms). `asOf` is when the session copy was last refreshed: a client whose
 * OUTCOME_DAYS end after it is still waiting.
 */
export function firstSessionBookings(input: {
  records: FirstSessionRecord[];
  histories: CustomerHistory[];
  taggedBookings: Set<number>;
  from: number;
  to: number;
  asOf: number;
}): FirstSessionBookings {
  const summary: FirstSessionBookings = {
    email: { ...emptyGroup(), viaLinks: 0, sameTherapist: 0, untagged: 0 },
    holdout: emptyGroup(),
    failed: 0,
    outcomeDays: OUTCOME_DAYS,
    linksTaggedFrom: LINKS_TAGGED_FROM,
    minToCompare: MIN_TO_COMPARE,
    dataAsOf: Number.isFinite(input.asOf) ? new Date(input.asOf).toISOString() : null,
  };
  const byKey = new Map(therapyHistories(input.histories).map((h) => [h.key, h.sessions]));
  // One row per first session; keep the latest if a session ever shows twice.
  const bySession = new Map<number, FirstSessionRecord>();
  for (const r of input.records) {
    if (r.createdAt < input.from || r.createdAt >= input.to) continue;
    const seen = bySession.get(r.sessionId);
    if (!seen || seen.createdAt < r.createdAt) bySession.set(r.sessionId, r);
  }

  for (const r of bySession.values()) {
    if (r.status === "failed") {
      summary.failed++;
      continue;
    }
    if (r.status === "claimed") continue;
    const group = r.arm === "email" ? summary.email : summary.holdout;
    group.clients++;

    const sessions = byKey.get(r.customerKey) ?? [];
    const first = sessions.find((s) => s.id === r.sessionId);
    const deadline = r.createdAt + OUTCOME_DAYS * DAY_MS;
    const next = sessions.filter(
      (s) => s.id !== r.sessionId && s.at > (first?.at ?? r.createdAt) && (s.createdAt ?? s.at) <= deadline,
    );
    const tagged = dublinDate(r.createdAt) >= LINKS_TAGGED_FROM;
    if (r.arm === "email" && !tagged) summary.email.untagged++;
    if (next.length === 0) {
      if (deadline > input.asOf) group.waiting++;
      continue;
    }
    group.booked++;
    if (r.arm === "email") {
      if (next.some((s) => input.taggedBookings.has(s.id))) summary.email.viaLinks++;
      if (r.calendarId !== null && next.some((s) => s.calendarId === r.calendarId)) summary.email.sameTherapist++;
    }
  }
  return summary;
}
