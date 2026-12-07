// Pure logic for the admin Overview's "Churn" tab (admin-analytics?action=churn),
// counted from the acuity_appointments copy and the outcomes staff record on
// customer_followups. No Deno or network imports, so it runs under Vitest
// (churn.test.ts) and its types are shared with the browser.
//
// Definitions (Art, 7 Dec 2026):
//   - Only paid therapy sessions count: individual, couples and youth.
//     Assessments are left out. Cancelled appointments never count.
//   - A client churns after a completed session when they go CHURN_DAYS with
//     no later session and nothing booked: no later session that was booked,
//     or took place, within CHURN_DAYS of it.
//   - A later session with a different therapist within the window is a
//     switch: not business churn, but shown against the therapist left.
//   - A client is counted for a period by their last completed session in it:
//     its service, therapist and session number (1 = their first paid
//     therapy session ever).
//   - "Continue later" with a follow-up date still to come isn't churn yet.
//   - The rate is churned ÷ decided (churned + kept), counting only clients
//     whose CHURN_DAYS have passed. Clients who rebooked early aren't counted
//     before then either: otherwise a recent month would only contain the
//     clients who stayed, and look like no one left.
//     Until then a client is still open and left out of the rate.
//   - Clients without an email can't be matched across bookings, so they're
//     left out and counted separately (as on the other boards).

import { DAY_MS } from "../admin-customer-insights/logic.ts";
import {
  type CalendarOption,
  type Comparison,
  type CustomerHistory,
  type DateRange,
  type NumberedSession,
  MAX_RANGE_DAYS,
  daysInRange,
  dublinDate,
  finalOn,
  isDate,
  parseComparison,
  periodsInRange,
} from "./logic.ts";

export const CHURN_DAYS = 30;
export const CHURN_SERVICES = ["individual", "couples", "youth"] as const;
export type ChurnService = (typeof CHURN_SERVICES)[number];
const SERVICE_SET = new Set<string>(CHURN_SERVICES);

/** Therapists with fewer decided clients than this are flagged as a small sample. */
export const SMALL_SAMPLE = 10;

// ---------------------------------------------------------------------------
// Staff outcomes (customer_followups)
// ---------------------------------------------------------------------------

/** Why a churned client left, from the latest outcome staff recorded after their last session. */
export const CHURN_REASONS = [
  "no_reason",
  "price",
  "timing",
  "not_interested",
  "other",
  "continue_later",
  "no_answer",
  "marked_booked",
] as const;
export type ChurnReason = (typeof CHURN_REASONS)[number];

const NOT_CONTINUING_REASONS = new Set<string>(["price", "timing", "not_interested", "other"]);

export interface FollowupState {
  outcome: string | null;
  outcomeAt: number | null;
  reasons: string[];
  /** Dublin date, YYYY-MM-DD. */
  followUpDue: string | null;
}

/** Reads customer_followups rows into a map by customer key; malformed rows are skipped. */
export function parseFollowups(rows: unknown): Map<string, FollowupState> {
  const out = new Map<string, FollowupState>();
  if (!Array.isArray(rows)) return out;
  for (const row of rows as Record<string, unknown>[]) {
    if (!row || typeof row.customer_key !== "string") continue;
    const at = typeof row.outcome_at === "string" ? Date.parse(row.outcome_at) : NaN;
    out.set(row.customer_key, {
      outcome: typeof row.outcome === "string" ? row.outcome : null,
      outcomeAt: Number.isNaN(at) ? null : at,
      reasons: Array.isArray(row.not_continuing_reasons)
        ? row.not_continuing_reasons.filter((r): r is string => NOT_CONTINUING_REASONS.has(r as string))
        : [],
      followUpDue: isDate(row.follow_up_due) ? row.follow_up_due : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// One client after one session
// ---------------------------------------------------------------------------

export type ChurnStatus = "open" | "paused" | "kept" | "churned";

export interface ChurnCheck {
  status: ChurnStatus;
  /** The CHURN_DAYS after the session have passed, so the outcome counts. */
  windowClosed: boolean;
  /** Kept, but the next session is with another therapist. */
  switched: boolean;
  /** Dublin date the window closed, for churned clients. */
  churnedOn: string | null;
  reasons: ChurnReason[];
  /** Their next paid therapy session after this one, if any (it may be booked ahead). */
  cameBackAt: number | null;
}

/** When a later session was settled: booked (if known) or held, whichever came first. */
function settledAt(session: NumberedSession): number {
  return session.createdAt === null ? session.at : Math.min(session.createdAt, session.at);
}

/** Whether a client churned after `session`, given their later therapy sessions (oldest first). */
export function checkAfter(
  session: NumberedSession,
  later: NumberedSession[],
  followup: FollowupState | undefined,
  now: number
): ChurnCheck {
  const deadline = session.at + CHURN_DAYS * DAY_MS;
  const next = later.find((s) => settledAt(s) <= deadline);
  const cameBackAt = later[0]?.at ?? null;
  const windowClosed = deadline <= now;
  if (next) {
    const switched = next.calendarId !== null && session.calendarId !== null && next.calendarId !== session.calendarId;
    return { status: "kept", windowClosed, switched, churnedOn: null, reasons: [], cameBackAt };
  }
  if (!windowClosed) return { status: "open", windowClosed, switched: false, churnedOn: null, reasons: [], cameBackAt };

  // Only an outcome recorded after this session describes this departure.
  const outcome = followup?.outcomeAt != null && followup.outcomeAt >= session.at ? followup : undefined;
  if (outcome?.outcome === "follow_up_later" && outcome.followUpDue && outcome.followUpDue >= dublinDate(now)) {
    return { status: "paused", windowClosed, switched: false, churnedOn: null, reasons: [], cameBackAt };
  }
  const reasons: ChurnReason[] =
    outcome?.outcome === "not_continuing"
      ? outcome.reasons.length
        ? (outcome.reasons as ChurnReason[])
        : ["other"]
      : outcome?.outcome === "follow_up_later"
        ? ["continue_later"]
        : outcome?.outcome === "no_answer"
          ? ["no_answer"]
          : outcome?.outcome === "booked"
            ? ["marked_booked"]
            : ["no_reason"];
  return { status: "churned", windowClosed, switched: false, churnedOn: dublinDate(deadline), reasons, cameBackAt };
}

// ---------------------------------------------------------------------------
// Clients counted in a period
// ---------------------------------------------------------------------------

export interface ChurnEntry {
  customerKey: string;
  /** Their last completed paid therapy session in the period. */
  session: NumberedSession;
  service: ChurnService;
  /** 1 = their first paid therapy session ever. */
  sessionNumber: number;
  check: ChurnCheck;
}

interface TherapyHistory {
  key: string;
  verified: boolean;
  sessions: NumberedSession[];
}

/** Each client's paid therapy sessions, oldest first. */
export function therapyHistories(histories: CustomerHistory[]): TherapyHistory[] {
  return histories
    .map((h) => ({
      key: h.key,
      verified: h.verified,
      sessions: h.sessions.filter((s) => s.category !== null && SERVICE_SET.has(s.category)),
    }))
    .filter((h) => h.sessions.length > 0);
}

/** One entry per verified client with a completed paid therapy session in the range. */
export function entriesIn(
  histories: TherapyHistory[],
  range: DateRange,
  followups: Map<string, FollowupState>,
  now: number
): { entries: ChurnEntry[]; unverified: number } {
  const entries: ChurnEntry[] = [];
  let unverified = 0;
  for (const h of histories) {
    let last = -1;
    h.sessions.forEach((s, i) => {
      if (s.at < now && s.date >= range.from && s.date <= range.to) last = i;
    });
    if (last === -1) continue;
    if (!h.verified) {
      unverified++;
      continue;
    }
    const session = h.sessions[last];
    entries.push({
      customerKey: h.key,
      session,
      service: session.category as ChurnService,
      sessionNumber: last + 1,
      check: checkAfter(session, h.sessions.slice(last + 1), followups.get(h.key), now),
    });
  }
  return { entries, unverified };
}

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

export interface ChurnCounts {
  /** Clients counted (completed a paid therapy session in the period). */
  active: number;
  churned: number;
  kept: number;
  /** Kept, but moved to another therapist. */
  switched: number;
  /** "Continue later" with the date still to come. */
  paused: number;
  /** Window still open (including clients who have already rebooked). */
  open: number;
  /** churned ÷ (churned + kept); null with nothing decided. */
  rate: number | null;
}

export function countEntries(entries: ChurnEntry[]): ChurnCounts {
  const c: ChurnCounts = { active: entries.length, churned: 0, kept: 0, switched: 0, paused: 0, open: 0, rate: null };
  for (const { check } of entries) {
    if (check.status === "kept" && !check.windowClosed) c.open++;
    else c[check.status]++;
    if (check.switched && check.windowClosed) c.switched++;
  }
  const decided = c.churned + c.kept;
  c.rate = decided > 0 ? c.churned / decided : null;
  return c;
}

export interface ChurnTotals extends ChurnCounts {
  /** Left after their first paid session, and after two or more. */
  byStage: { first: ChurnCounts; later: ChurnCounts };
  /** Churned clients per reason; a client with two reasons counts under both. */
  byReason: { reason: ChurnReason; clients: number }[];
  byService: { service: ChurnService; counts: ChurnCounts }[];
  /** Verified clients left out: no email to match their bookings. */
  unverified: number;
  /** Figures can still change until this date (the last window closes). */
  finalOn: string;
}

export function churnTotals(entries: ChurnEntry[], unverified: number, range: DateRange): ChurnTotals {
  const reasons = new Map<ChurnReason, number>();
  for (const e of entries) {
    if (e.check.status !== "churned") continue;
    for (const r of e.check.reasons) reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  return {
    ...countEntries(entries),
    byStage: {
      first: countEntries(entries.filter((e) => e.sessionNumber === 1)),
      later: countEntries(entries.filter((e) => e.sessionNumber > 1)),
    },
    byReason: CHURN_REASONS.filter((r) => reasons.has(r)).map((reason) => ({ reason, clients: reasons.get(reason)! })),
    byService: CHURN_SERVICES.map((service) => ({
      service,
      counts: countEntries(entries.filter((e) => e.service === service)),
    })),
    unverified,
    finalOn: finalOn(range.to, CHURN_DAYS),
  };
}

export interface TherapistChurn {
  calendarId: number | null;
  therapist: string;
  counts: ChurnCounts;
  /** Fewer than SMALL_SAMPLE decided clients. */
  smallSample: boolean;
}

/** Per therapist of the counted session, most clients first. */
export function churnByTherapist(entries: ChurnEntry[], calendars: CalendarOption[]): TherapistChurn[] {
  const names = new Map(calendars.map((c) => [c.id, c.name]));
  const groups = new Map<number | null, ChurnEntry[]>();
  for (const e of entries) {
    const id = e.session.calendarId;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(e);
  }
  return [...groups]
    .map(([calendarId, group]) => {
      const counts = countEntries(group);
      return {
        calendarId,
        therapist: calendarId === null ? "Unknown therapist" : (names.get(calendarId) ?? `Calendar ${calendarId}`),
        counts,
        smallSample: counts.churned + counts.kept < SMALL_SAMPLE,
      };
    })
    .sort((a, b) => b.counts.active - a.counts.active || a.therapist.localeCompare(b.therapist));
}

export interface ChurnPoint {
  /** First of the month. */
  key: string;
  counts: ChurnCounts;
  byService: Record<ChurnService, ChurnCounts>;
  /** Every window in the month has closed. */
  final: boolean;
  finalOn: string;
}

/** Churn per calendar month of the range. */
export function churnSeries(
  histories: TherapyHistory[],
  range: DateRange,
  followups: Map<string, FollowupState>,
  now: number
): ChurnPoint[] {
  const today = dublinDate(now);
  return periodsInRange(range, "month").map((period) => {
    const { entries } = entriesIn(histories, period, followups, now);
    const on = finalOn(period.to, CHURN_DAYS);
    return {
      key: period.key,
      counts: countEntries(entries),
      byService: Object.fromEntries(
        CHURN_SERVICES.map((s) => [s, countEntries(entries.filter((e) => e.service === s))])
      ) as Record<ChurnService, ChurnCounts>,
      final: on <= today,
      finalOn: on,
    };
  });
}

export interface ChurnReport {
  totals: ChurnTotals;
  compare: ChurnTotals | null;
  series: ChurnPoint[];
  byTherapist: TherapistChurn[];
}

export function churnReport(input: {
  histories: CustomerHistory[];
  followups: Map<string, FollowupState>;
  calendars: CalendarOption[];
  params: ChurnParams;
  now: number;
}): ChurnReport {
  const therapy = therapyHistories(input.histories);
  const current = entriesIn(therapy, input.params.range, input.followups, input.now);
  const previous = input.params.compare
    ? entriesIn(therapy, input.params.compareRange, input.followups, input.now)
    : null;
  return {
    totals: churnTotals(current.entries, current.unverified, input.params.range),
    compare: previous ? churnTotals(previous.entries, previous.unverified, input.params.compareRange) : null,
    series: churnSeries(therapy, input.params.range, input.followups, input.now),
    byTherapist: churnByTherapist(current.entries, input.calendars),
  };
}

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

export interface ChurnParams extends Comparison {
  range: DateRange;
  /** False when the comparison is switched off. */
  compare: boolean;
}

export function parseChurnParams(search: URLSearchParams): ChurnParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > MAX_RANGE_DAYS) return "The date range can be at most three years";
  const compare = search.get("compare") !== "off";
  const comparison = parseComparison(compare ? search : new URLSearchParams(), range);
  if (typeof comparison === "string") return comparison;
  return { range, compare, ...comparison };
}
