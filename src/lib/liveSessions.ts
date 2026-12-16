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
import { contactedSince } from "./contactSince";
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

/** From this session on, therapy clients are counted together. */
export const LAST_STEP = 5;

export interface NextBookedStep {
  id: string;
  /** "Session 1 → 2", "Session 5 or later → next", "Assessment → next". */
  label: string;
  /** Clients whose session of this kind ended. */
  clients: number;
  /** Of those, how many have their next session booked. */
  booked: number;
}

/** Which "Next one booked, by session" box a session counts in. */
export function nextBookedStepId(s: LiveSession): string {
  if (s.kind !== "therapy") return s.kind;
  if (s.sessionNumber === null) return "therapy-unknown";
  return `session-${Math.min(Math.max(1, s.sessionNumber), LAST_STEP)}`;
}

/**
 * "Next one booked" split by the session each client just had: of the clients
 * whose first session ended, how many have their second booked, and so on.
 * Therapy steps 1 to LAST_STEP always show; the rest only when someone's in them.
 */
export function nextBookedBySession(ended: readonly LiveSession[]): NextBookedStep[] {
  const steps: NextBookedStep[] = [];
  for (let n = 1; n < LAST_STEP; n++) steps.push({ id: `session-${n}`, label: `Session ${n} → ${n + 1}`, clients: 0, booked: 0 });
  steps.push({ id: `session-${LAST_STEP}`, label: `Session ${LAST_STEP} or later → next`, clients: 0, booked: 0 });
  steps.push({ id: "intro", label: "Introductory call → next", clients: 0, booked: 0 });
  steps.push({ id: "assessment", label: "Assessment → next", clients: 0, booked: 0 });
  steps.push({ id: "therapy-unknown", label: "Therapy, session number not known", clients: 0, booked: 0 });

  for (const s of ended) {
    const step = steps.find((x) => x.id === nextBookedStepId(s));
    if (!step) continue;
    step.clients++;
    if (s.nextAt !== null) step.booked++;
  }
  return steps.filter((step, i) => i < LAST_STEP || step.clients > 0);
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
