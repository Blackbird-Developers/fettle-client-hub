// Front-end rules for the admin Live sessions page: which list each session
// belongs in at this moment, and whether the client still needs contacting.
// The sessions come from supabase/functions/admin-live-sessions; their start
// and end times are known ahead, so the page moves them along by the clock
// between refreshes.

import {
  type LiveSession,
  type LiveSessionsResponse,
  ENDED_HOURS,
} from "../../supabase/functions/admin-live-sessions/logic.ts";
import type { CustomerFollowup } from "./customerFollowups";

export type { LiveSession, LiveSessionsResponse };
export { ENDED_HOURS };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** A client just contacted stays under "To contact" this long, so there's time to add a note or send the WhatsApp. */
export const LINGER_MS = 2 * MINUTE_MS;
/** Sessions that ended longer ago than this don't set off an alert (e.g. the laptop was asleep). */
export const ALERT_WITHIN_MS = 10 * MINUTE_MS;

export interface LiveFeed {
  /** Happening now, the one ending soonest first. */
  inSession: LiveSession[];
  /** Ended in the last ENDED_HOURS, latest first, one per client. */
  ended: LiveSession[];
  /** Not started yet, soonest first. */
  upcoming: LiveSession[];
}

export function splitLiveSessions(sessions: readonly LiveSession[], now: number): LiveFeed {
  const ended: LiveSession[] = [];
  const clients = new Set<string>();
  for (const s of [...sessions].sort((a, b) => b.endsAt - a.endsAt)) {
    if (s.endsAt > now || s.endsAt <= now - ENDED_HOURS * HOUR_MS || clients.has(s.customerKey)) continue;
    clients.add(s.customerKey);
    ended.push(s);
  }
  return {
    inSession: sessions.filter((s) => s.startsAt <= now && s.endsAt > now).sort((a, b) => a.endsAt - b.endsAt),
    ended,
    upcoming: sessions.filter((s) => s.startsAt > now).sort((a, b) => a.startsAt - b.startsAt),
  };
}

/** When staff last marked the client contacted or logged an outcome, if that was since `since`. */
export function contactedSince(followup: CustomerFollowup | undefined, since: number): number | null {
  if (!followup) return null;
  const times = [
    followup.contacted ? followup.contacted_at : null,
    // A cleared outcome was logged by mistake, so it doesn't count.
    followup.outcome ? followup.outcome_at : null,
  ]
    .map((iso) => (iso ? Date.parse(iso) : NaN))
    .filter((ms) => ms >= since);
  return times.length > 0 ? Math.max(...times) : null;
}

/**
 * The follow-up as this session's row should show it. "Contacted" or an
 * outcome from before the session was about an earlier one, so it's left off;
 * the note and the number of attempts stay.
 */
export function followupForSession(
  followup: CustomerFollowup | undefined,
  since: number
): CustomerFollowup | undefined {
  if (!followup || contactedSince(followup, since) !== null) return followup;
  return {
    ...followup,
    contacted: false,
    contacted_at: null,
    contacted_by_email: null,
    outcome: null,
    outcome_at: null,
    outcome_by_email: null,
    not_continuing_reasons: null,
    not_continuing_other: null,
    follow_up_due: null,
  };
}

export type LiveStatus = "to_contact" | "contacted" | "booked";

export const LIVE_STATUSES: { id: LiveStatus; label: string; empty: string }[] = [
  { id: "to_contact", label: "To contact", empty: "No one to contact right now. Clients appear here as their sessions end." },
  { id: "contacted", label: "Contacted", empty: "No one has been contacted after a session in the last 24 hours." },
  { id: "booked", label: "Next one booked", empty: "No one whose session ended in the last 24 hours has their next one booked yet." },
];

export function liveStatus(session: LiveSession, followup: CustomerFollowup | undefined): LiveStatus {
  if (session.nextAt !== null) return "booked";
  return contactedSince(followup, session.startsAt) === null ? "to_contact" : "contacted";
}

/** The ended sessions under one tab, with clients contacted moments ago still under "To contact". */
export function endedRows(
  ended: readonly LiveSession[],
  byKey: ReadonlyMap<string, CustomerFollowup>,
  status: LiveStatus,
  now: number
): LiveSession[] {
  return ended.filter((s) => {
    const followup = byKey.get(s.customerKey);
    const current = liveStatus(s, followup);
    if (current === status) return true;
    const at = contactedSince(followup, s.startsAt);
    return status === "to_contact" && current === "contacted" && at !== null && now - at < LINGER_MS;
  });
}

export function liveStatusCounts(
  ended: readonly LiveSession[],
  byKey: ReadonlyMap<string, CustomerFollowup>
): Record<LiveStatus, number> {
  const counts: Record<LiveStatus, number> = { to_contact: 0, contacted: 0, booked: 0 };
  for (const s of ended) counts[liveStatus(s, byKey.get(s.customerKey))]++;
  return counts;
}

/** Sessions that ended after `from` and up to `now`, recently enough to alert about. */
export function sessionsEndedBetween(sessions: readonly LiveSession[], from: number, now: number): LiveSession[] {
  return sessions.filter((s) => s.endsAt > Math.max(from, now - ALERT_WITHIN_MS) && s.endsAt <= now);
}

const KIND_LABELS: Record<LiveSession["kind"], string> = {
  therapy: "Therapy",
  intro: "Introductory call",
  assessment: "Assessment",
};

/** "First session", "Session 5", or the kind of appointment. */
export function sessionLabel(s: LiveSession): string {
  if (s.kind !== "therapy" || s.sessionNumber === null) return KIND_LABELS[s.kind];
  return s.sessionNumber === 1 ? "First session" : `Session ${s.sessionNumber}`;
}

/** "under a minute", "12 min", "3 h 5 min". */
export function durationText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE_MS);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** How far through the session we are, 0 to 100. */
export function progressPercent(s: LiveSession, now: number): number {
  return Math.round(Math.min(1, Math.max(0, (now - s.startsAt) / (s.endsAt - s.startsAt))) * 100);
}
