// Pure logic for the admin Churn section's "Cohorts" page
// (admin-analytics?action=cohorts), counted from the acuity_appointments copy.
// No Deno or network imports, so it runs under Vitest (cohorts.test.ts) and
// its types are shared with the browser.
//
// Based on Amplitude's cohort retention method (agreed with Art, 7 Dec 2026):
//   - Acquisition cohorts: clients grouped by the calendar month of their
//     first paid therapy session (individual, couples or youth; as on the
//     Churn page, assessments are left out).
//   - Month N is the Nth calendar month after that. A client is retained in
//     month N when they had a paid session in it, whatever happened in the
//     months between. Only sessions that have taken place count.
//   - Month 0 is the starting month, so always 100%.
//   - Behavioural cohorts split the same clients by something they did, so
//     "did" and "didn't" can be compared month by month. They show what goes
//     with staying, not what causes it.
//   - Clients without an email are left out, as on the other boards.

import { DAY_MS } from "../admin-customer-insights/logic.ts";
import { type ChurnService, CHURN_SERVICES, therapyHistories } from "./churn.ts";
import { type CalendarOption, type CustomerHistory, type NumberedSession, dublinDate, monthStart } from "./logic.ts";

/** Columns shown: month 0 and the 12 after it. */
export const COHORT_MONTHS = 12;
/** Cohorts offered: this many most recent starting months. */
export const COHORT_COUNTS = [6, 12, 18, 24] as const;
export const DEFAULT_COHORT_COUNT = 12;
/** Cohorts smaller than this are flagged as a small sample. */
export const SMALL_COHORT = 10;
/** "Second session soon": within this many days of the first. */
export const SECOND_SESSION_DAYS = 14;
/** "Started with a bundle": a session booked with a bundle code within this many days of the first. */
export const BUNDLE_START_DAYS = 30;

export const BEHAVIOURS = ["second_soon", "self_booked", "hub_account", "bundle", "free_call"] as const;
export type Behaviour = (typeof BEHAVIOURS)[number];

/** What's known about each client for the behavioural cohorts. */
export interface CohortExtras {
  /** Appointment ids booked with a bundle (certificate) code. */
  bundleSessionIds: Set<number>;
  /** Customer key → times of their non-cancelled free calls (Let's Talk / Introduction Chat). */
  freeCalls: Map<string, number[]>;
  /** Normalised emails with a My Fettle account. */
  portalEmails: Set<string>;
}

export interface CohortFilters {
  service: ChurnService | null;
  calendarId: number | null;
}

/** "2026-10-01" plus n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

/** Whole calendar months from one month start to another. */
function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

interface CohortClient {
  key: string;
  start: string;
  service: ChurnService;
  calendarId: number | null;
  /** Month offsets (0 = start) with a completed paid session. */
  activeMonths: Set<number>;
  /** Each behaviour: true, false, or null when it can't be told yet. */
  behaviours: Record<Behaviour, boolean | null>;
}

const SELF_BOOKED = new Set(["acuity_page", "website", "hub"]);
const TEAM_BOOKED = new Set(["main_account", "team"]);

function behavioursOf(key: string, sessions: NumberedSession[], extras: CohortExtras, now: number): CohortClient["behaviours"] {
  const first = sessions[0];
  const second = sessions[1];
  const soonBy = first.at + SECOND_SESSION_DAYS * DAY_MS;
  const bundleBy = first.at + BUNDLE_START_DAYS * DAY_MS;
  const email = key.startsWith("email:") ? key.slice(6) : null;
  return {
    // Unknown until the 14 days have passed, unless session 2 already happened in them.
    second_soon:
      second && second.at <= soonBy && second.at < now ? true : soonBy <= now ? false : null,
    self_booked: first.bookingSource === null ? null : SELF_BOOKED.has(first.bookingSource) ? true : TEAM_BOOKED.has(first.bookingSource) ? false : null,
    hub_account: email === null ? null : extras.portalEmails.has(email),
    bundle:
      sessions.some((s) => s.at <= bundleBy && extras.bundleSessionIds.has(s.id)) ? true : bundleBy <= now ? false : null,
    free_call: (extras.freeCalls.get(key) ?? []).some((at) => at < first.at),
  };
}

/** Verified clients whose first paid therapy session has taken place, with what they did. */
export function cohortClients(histories: CustomerHistory[], extras: CohortExtras, now: number): CohortClient[] {
  const clients: CohortClient[] = [];
  for (const h of therapyHistories(histories)) {
    if (!h.verified) continue;
    const done = h.sessions.filter((s) => s.at < now);
    if (done.length === 0) continue;
    const first = done[0];
    const start = monthStart(first.date);
    clients.push({
      key: h.key,
      start,
      service: first.category as ChurnService,
      calendarId: first.calendarId,
      activeMonths: new Set(done.map((s) => monthsBetween(start, monthStart(s.date)))),
      behaviours: behavioursOf(h.key, h.sessions, extras, now),
    });
  }
  return clients;
}

/** One cell: of `eligible` clients, `retained` had a session in that month. */
export interface CohortCell {
  month: number;
  retained: number;
  /** Clients the month can be counted for (the month has started). */
  eligible: number;
  rate: number | null;
  /** The month hasn't finished, so the figure can still go up. */
  partial: boolean;
}

export interface CohortRow {
  /** First of the starting month. */
  start: string;
  clients: number;
  smallSample: boolean;
  /** Month 0 to COHORT_MONTHS; only months that have started. */
  cells: CohortCell[];
}

/**
 * Retention for a group of clients, month by month. A client counts for a
 * month once it has started; with `finishedOnly` (averages across cohorts),
 * once it has ended, so a half-finished month doesn't drag the average down.
 */
function curve(clients: CohortClient[], currentMonth: string, finishedOnly = false): CohortCell[] {
  const cells: CohortCell[] = [];
  for (let month = 0; month <= COHORT_MONTHS; month++) {
    let retained = 0;
    let eligible = 0;
    let partial = false;
    for (const c of clients) {
      const at = addMonths(c.start, month);
      if (at > currentMonth || (finishedOnly && at === currentMonth)) continue;
      eligible++;
      if (at === currentMonth) partial = true;
      if (c.activeMonths.has(month)) retained++;
    }
    if (eligible === 0) break;
    cells.push({ month, retained, eligible, rate: retained / eligible, partial });
  }
  return cells;
}

export interface BehaviourComparison {
  behaviour: Behaviour;
  did: { clients: number; curve: CohortCell[] };
  didNot: { clients: number; curve: CohortCell[] };
  /** Clients it can't be told for yet (e.g. started under 14 days ago). */
  unknown: number;
}

export interface CohortReport {
  /** Newest cohort first. */
  rows: CohortRow[];
  /** All the cohorts together, month by month, finished months only. */
  average: CohortCell[];
  behaviours: BehaviourComparison[];
  clients: number;
  /** Filter options: therapists with a first session in these cohorts. */
  therapists: CalendarOption[];
}

export interface CohortParams {
  /** How many starting months, counting back from this one. */
  count: number;
  filters: CohortFilters;
}

export function cohortReport(input: {
  histories: CustomerHistory[];
  extras: CohortExtras;
  calendars: CalendarOption[];
  params: CohortParams;
  now: number;
}): CohortReport {
  const currentMonth = monthStart(dublinDate(input.now));
  const firstMonth = addMonths(currentMonth, -(input.params.count - 1));
  const inRange = cohortClients(input.histories, input.extras, input.now).filter((c) => c.start >= firstMonth);
  const { service, calendarId } = input.params.filters;
  const clients = inRange.filter(
    (c) => (service === null || c.service === service) && (calendarId === null || c.calendarId === calendarId)
  );

  const rows: CohortRow[] = [];
  for (let start = currentMonth; start >= firstMonth; start = addMonths(start, -1)) {
    const group = clients.filter((c) => c.start === start);
    rows.push({ start, clients: group.length, smallSample: group.length < SMALL_COHORT, cells: curve(group, currentMonth) });
  }

  const names = new Map(input.calendars.map((c) => [c.id, c.name]));
  const therapistIds = [...new Set(inRange.map((c) => c.calendarId).filter((id): id is number => id !== null))];

  return {
    rows,
    average: curve(clients, currentMonth, true),
    behaviours: BEHAVIOURS.map((behaviour) => {
      const did = clients.filter((c) => c.behaviours[behaviour] === true);
      const didNot = clients.filter((c) => c.behaviours[behaviour] === false);
      return {
        behaviour,
        did: { clients: did.length, curve: curve(did, currentMonth, true) },
        didNot: { clients: didNot.length, curve: curve(didNot, currentMonth, true) },
        unknown: clients.length - did.length - didNot.length,
      };
    }),
    clients: clients.length,
    therapists: therapistIds
      .map((id) => ({ id, name: names.get(id) ?? `Calendar ${id}` }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function parseCohortParams(search: URLSearchParams): CohortParams | string {
  const count = Number(search.get("count") ?? DEFAULT_COHORT_COUNT);
  if (!(COHORT_COUNTS as readonly number[]).includes(count)) return `count must be one of ${COHORT_COUNTS.join(", ")}`;
  const service = search.get("service");
  if (service !== null && !(CHURN_SERVICES as readonly string[]).includes(service)) return "service must be individual, couples or youth";
  const calendar = search.get("calendar");
  if (calendar !== null && !/^\d+$/.test(calendar)) return "calendar must be a number";
  return {
    count,
    filters: { service: service as ChurnService | null, calendarId: calendar === null ? null : Number(calendar) },
  };
}
