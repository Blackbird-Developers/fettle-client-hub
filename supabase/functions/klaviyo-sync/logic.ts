// Pure rules for klaviyo-sync: keeps every client's Klaviyo profile in step
// with what the hub knows, and tells Klaviyo when something happens.
//
// The hub does NOT decide who gets which email. It publishes facts:
//   - profile properties on every client (sessions completed, next session
//     booked, portal account yes/no, bundle sessions left, bundle expiry...)
//   - an event when a fact changes (session completed, session booked,
//     portal account created, bundle used up)
// Klaviyo flows do the rest: they start on an event (or on the bundle expiry
// date), wait, and check the profile before each email. A client who books
// has hub_next_session_booked = true within the hour, so the flow drops them.
//
// Only what changed since the last run is sent, so the job can run as often
// as the Acuity copy refreshes and settles by itself. The first time a client
// is seen, their profile is sent with no events: history never starts a flow.
//
// No Deno or network imports, so it runs under Vitest (logic.test.ts).

import { dublinDate } from "../admin-analytics/logic.ts";

export const DAY_MS = 86_400_000;

/** New names on purpose: none of Fettle's existing Klaviyo flows listen to these. */
export const METRICS = {
  session_completed: "Hub Session Completed",
  session_booked: "Hub Session Booked",
  account_created: "Hub Portal Account Created",
  bundle_used_up: "Hub Bundle Used Up",
  // For the flows Fettle doesn't have yet (docs/KLAVIYO_SYNC.md, "Gap flows").
  intro_missed: "Hub Intro Call Missed",
  quoted: "Hub Quoted",
  session_cancelled: "Hub Session Cancelled",
} as const;

/**
 * Where a client is, for Klaviyo segments. Only paid sessions (therapy and
 * assessments) count here; free intro calls make someone an enquiry.
 *   enquiry       free call booked or held, no paid session yet
 *   first_booked  first paid session booked, none held yet
 *   first_done    one paid session held, nothing booked, within 30 days
 *   active        a paid session booked, or one held within 30 days
 *   lapsed        nothing booked, last paid session 31 to 90 days ago
 *   churned       nothing booked, last paid session over 90 days ago
 * 30 days matches the admin Churn tab (admin-analytics/churn.ts).
 */
export type Stage = "enquiry" | "first_booked" | "first_done" | "active" | "lapsed" | "churned";
export const LAPSED_AFTER_DAYS = 30;
export const CHURNED_AFTER_DAYS = 90;

/** Most profiles one run sends. KLAVIYO_SYNC_MAX can lower it, never raise it. */
export const MAX_PROFILES_CEILING = 300;
/** A completed session older than this is history, not news: no event. */
export const SESSION_NEWS_DAYS = 3;

const HUB_URL = "https://my.fettle.ie";

export interface RunConfig {
  live: boolean;
  max: number;
}

// Fails safe: a dry run unless the live flag is exactly "true"; the cap can
// only go down.
export function readConfig(env: (name: string) => string | undefined): RunConfig {
  const raw = (env("KLAVIYO_SYNC_MAX") ?? "").trim();
  const parsed = /^\d+$/.test(raw) ? Number(raw) : MAX_PROFILES_CEILING;
  return { live: env("KLAVIYO_SYNC_LIVE") === "true", max: Math.min(parsed, MAX_PROFILES_CEILING) };
}

/** A therapy session from the Acuity copy (not cancelled). */
export interface SessionInput {
  id: number;
  customerKey: string;
  /** therapy, intro or assessment. Missing means therapy (older callers). */
  kind?: string;
  /** Acuity label names, e.g. "No Show", "Quoted". */
  labels?: string[];
  firstName: string | null;
  /** The therapist's calendar name, e.g. "Sarah Murphy". */
  calendar: string | null;
  category: string | null;
  at: number;
}

/** A bundle from the admin Bundles snapshot. */
export interface BundleInput {
  code: string;
  email: string | null;
  name: string | null;
  bundleName: string;
  totalCredits: number | null;
  remainingCredits: number;
  expiresAt: string | null;
}

/** Everything the hub publishes about one client. Dates are Dublin YYYY-MM-DD. */
export interface ClientState {
  first_name: string | null;
  sessions_completed: number;
  last_session_id: number | null;
  last_session_date: string | null;
  therapist_first_name: string | null;
  service: string | null;
  next_session_booked: boolean;
  next_session_id: number | null;
  next_session_date: string | null;
  has_portal_account: boolean;
  bundle_sessions_left: number;
  bundle_code: string | null;
  bundle_name: string | null;
  bundle_expires_on: string | null;
  not_continuing: boolean;
  unsubscribed: boolean;
  // Added for the gap flows. Optional so states saved before them still
  // parse; a missing field means "not known yet" and never starts a flow.
  stage?: Stage | null;
  intro_call_date?: string | null;
  intro_missed_id?: number | null;
  quoted_id?: number | null;
  last_cancelled_id?: number | null;
  last_cancelled_date?: string | null;
}

/** A cancelled paid session from the Acuity copy. */
export interface CancelledInput {
  id: number;
  customerKey: string;
  at: number;
}

export interface StateInput {
  now: number;
  sessions: SessionInput[];
  bundles: BundleInput[];
  /** Normalised emails with a hub account. */
  portalEmails: Set<string>;
  /** Unsubscribed, bounced or complained (email_suppressions). */
  suppressed: Set<string>;
  /** Customer keys staff marked Not continuing. */
  notContinuing: Set<string>;
  /** Cancelled paid sessions (recent and upcoming). Optional for older callers. */
  cancelled?: CancelledInput[];
}

export interface PlannedEvent {
  metric: string;
  /** Klaviyo's unique_id: a repeat of the same event is ignored. */
  uniqueId: string;
  properties: Record<string, string | number | boolean>;
}

export interface PlannedUpdate {
  email: string;
  state: ClientState;
  /** True the first time this client is sent. */
  isNew: boolean;
  events: PlannedEvent[];
}

export interface Plan {
  updates: PlannedUpdate[];
  /** Clients whose profile changed but are left for the next run (the cap). */
  waiting: number;
  unchanged: number;
}

const emailOfKey = (key: string) => (key.startsWith("email:") ? key.slice(6) : null);

const isPaid = (s: SessionInput) => (s.kind ?? "therapy") !== "intro";
const hasLabel = (s: SessionInput, re: RegExp) => (s.labels ?? []).some((l) => re.test(l.trim()));
const NO_SHOW = /^no[\s-]?shows?$/i;
const QUOTED = /^quoted$/i;

/** The client's stage from their (not cancelled) sessions. */
export function stageOf(completed: SessionInput[], upcoming: SessionInput[], now: number): Stage | null {
  const heldPaid = completed.filter(isPaid);
  const bookedPaid = upcoming.filter(isPaid);
  if (heldPaid.length === 0 && bookedPaid.length === 0) {
    return completed.length + upcoming.length > 0 ? "enquiry" : null;
  }
  if (heldPaid.length === 0) return "first_booked";
  if (bookedPaid.length > 0) return "active";
  const since = daysBetween(heldPaid[heldPaid.length - 1].at, now);
  if (since <= LAPSED_AFTER_DAYS) return heldPaid.length === 1 ? "first_done" : "active";
  return since <= CHURNED_AFTER_DAYS ? "lapsed" : "churned";
}

const dayNumber = (ms: number) => Math.round(Date.parse(`${dublinDate(ms)}T00:00:00Z`) / DAY_MS);
/** Whole Dublin calendar days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: number, to: number) => dayNumber(to) - dayNumber(from);

/** "Sarah" from the calendar "Sarah Murphy"; null when there is no usable name. */
export function therapistFirstName(calendar: string | null): string | null {
  const first = (calendar ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}'’-]{2,}$/u.test(first) ? first : null;
}

export function signupUrl(email: string): string {
  const params = new URLSearchParams({ email, utm_source: "klaviyo", utm_medium: "email", utm_campaign: "portal_account" });
  return `${HUB_URL}/signup?${params.toString()}`;
}

/** The current state of every client with an email, keyed by email. */
export function buildStates(input: StateInput): Map<string, ClientState> {
  const { now } = input;
  interface Working {
    key: string;
    firstName: string | null;
    completed: SessionInput[];
    upcoming: SessionInput[];
    bundles: BundleInput[];
    cancelled: CancelledInput[];
  }
  const clients = new Map<string, Working>();
  const clientFor = (email: string, key: string): Working => {
    let client = clients.get(email);
    if (!client) {
      client = { key, firstName: null, completed: [], upcoming: [], bundles: [], cancelled: [] };
      clients.set(email, client);
    }
    return client;
  };

  for (const session of [...input.sessions].sort((a, b) => a.at - b.at || a.id - b.id)) {
    const email = emailOfKey(session.customerKey);
    if (!email) continue; // no email, nothing to sync
    const client = clientFor(email, session.customerKey);
    if (session.at < now) client.completed.push(session);
    else client.upcoming.push(session);
    if (session.firstName?.trim()) client.firstName = session.firstName.trim();
  }
  for (const c of input.cancelled ?? []) {
    const email = emailOfKey(c.customerKey);
    // Only for people already known from a session or bundle.
    const client = email ? clients.get(email) : undefined;
    if (client) client.cancelled.push(c);
  }
  for (const bundle of input.bundles) {
    const email = (bundle.email ?? "").trim().toLowerCase();
    if (!email) continue;
    const client = clientFor(email, `email:${email}`);
    client.bundles.push(bundle);
    if (!client.firstName && bundle.name?.trim()) client.firstName = bundle.name.trim().split(/\s+/)[0];
  }

  const states = new Map<string, ClientState>();
  for (const [email, client] of clients) {
    const last = client.completed[client.completed.length - 1] ?? null;
    const next = client.upcoming[0] ?? null;
    // Usable bundles: sessions left and not expired. The one that expires
    // soonest is the one the emails talk about.
    const usable = client.bundles
      .filter((b) => b.remainingCredits > 0 && (!b.expiresAt || Date.parse(b.expiresAt) > now))
      .sort((a, b) => (a.expiresAt ? Date.parse(a.expiresAt) : Infinity) - (b.expiresAt ? Date.parse(b.expiresAt) : Infinity));
    const bundle = usable[0] ?? null;
    const all = [...client.completed, ...client.upcoming];
    const intros = all.filter((s) => !isPaid(s));
    const lastIntro = intros[intros.length - 1] ?? null;
    const missed = client.completed.filter((s) => !isPaid(s) && hasLabel(s, NO_SHOW));
    const quoted = all.filter((s) => hasLabel(s, QUOTED));
    const lastCancelled = [...client.cancelled].sort((a, b) => a.id - b.id)[client.cancelled.length - 1] ?? null;
    states.set(email, {
      first_name: client.firstName,
      sessions_completed: client.completed.length,
      last_session_id: last?.id ?? null,
      last_session_date: last ? dublinDate(last.at) : null,
      therapist_first_name: last ? therapistFirstName(last.calendar) : null,
      service: last?.category ?? null,
      next_session_booked: !!next,
      next_session_id: next?.id ?? null,
      next_session_date: next ? dublinDate(next.at) : null,
      has_portal_account: input.portalEmails.has(email),
      bundle_sessions_left: usable.reduce((sum, b) => sum + b.remainingCredits, 0),
      bundle_code: bundle?.code ?? null,
      bundle_name: bundle?.bundleName ?? null,
      bundle_expires_on: bundle?.expiresAt ? dublinDate(Date.parse(bundle.expiresAt)) : null,
      not_continuing: input.notContinuing.has(client.key),
      unsubscribed: input.suppressed.has(email),
      stage: stageOf(client.completed, client.upcoming, now),
      intro_call_date: lastIntro ? dublinDate(lastIntro.at) : null,
      intro_missed_id: missed.length ? missed[missed.length - 1].id : null,
      quoted_id: quoted.length ? quoted[quoted.length - 1].id : null,
      last_cancelled_id: lastCancelled?.id ?? null,
      last_cancelled_date: lastCancelled ? dublinDate(lastCancelled.at) : null,
    });
  }
  return states;
}

/** What happened between two states. Nothing for a client seen for the first time. */
export function eventsBetween(email: string, prev: ClientState | null, next: ClientState, now: number): PlannedEvent[] {
  // Events start flows, so none for people who must not be emailed.
  if (!prev || next.unsubscribed || next.not_continuing) return [];
  const today = dublinDate(now);
  const common = {
    sessions_completed: next.sessions_completed,
    next_session_booked: next.next_session_booked,
    has_portal_account: next.has_portal_account,
    bundle_sessions_left: next.bundle_sessions_left,
  };
  const events: PlannedEvent[] = [];

  const recentSession =
    !!next.last_session_date &&
    daysBetween(Date.parse(`${next.last_session_date}T12:00:00Z`), now) <= SESSION_NEWS_DAYS;
  if (next.sessions_completed > prev.sessions_completed && next.last_session_id !== null && recentSession) {
    events.push({
      metric: METRICS.session_completed,
      uniqueId: `completed:${next.last_session_id}`,
      properties: {
        ...common,
        session_number: next.sessions_completed,
        session_date: next.last_session_date!,
        ...(next.therapist_first_name ? { therapist_first_name: next.therapist_first_name } : {}),
        ...(next.service ? { service: next.service } : {}),
      },
    });
  }
  if (!prev.next_session_booked && next.next_session_booked && next.next_session_id !== null) {
    events.push({
      metric: METRICS.session_booked,
      uniqueId: `booked:${next.next_session_id}`,
      properties: { ...common, session_date: next.next_session_date! },
    });
  }
  if (!prev.has_portal_account && next.has_portal_account) {
    events.push({ metric: METRICS.account_created, uniqueId: `account:${email}`, properties: common });
  }
  // Used up, not expired: the old bundle was still in date.
  const prevInDate = !prev.bundle_expires_on || prev.bundle_expires_on >= today;
  if (prev.bundle_sessions_left > 0 && next.bundle_sessions_left === 0 && prev.bundle_code && prevInDate) {
    events.push({
      metric: METRICS.bundle_used_up,
      uniqueId: `usedup:${prev.bundle_code}`,
      properties: { ...common, ...(prev.bundle_name ? { bundle_name: prev.bundle_name } : {}) },
    });
  }
  // Gap flows. "prev.x === undefined" means the last state was saved before
  // these fields existed: treat it as a first sighting and send nothing.
  const changedTo = (key: "intro_missed_id" | "quoted_id" | "last_cancelled_id") =>
    prev[key] !== undefined && next[key] != null && next[key] !== prev[key];
  if (changedTo("intro_missed_id")) {
    events.push({ metric: METRICS.intro_missed, uniqueId: `missed:${next.intro_missed_id}`, properties: common });
  }
  if (changedTo("quoted_id")) {
    events.push({ metric: METRICS.quoted, uniqueId: `quoted:${next.quoted_id}`, properties: common });
  }
  // Only cancellations of a session that was still to come (or a few days
  // back): an old one turning up in the copy is history.
  const cancelledRecent =
    !!next.last_cancelled_date &&
    daysBetween(Date.parse(`${next.last_cancelled_date}T12:00:00Z`), now) <= SESSION_NEWS_DAYS;
  if (changedTo("last_cancelled_id") && cancelledRecent) {
    events.push({
      metric: METRICS.session_cancelled,
      uniqueId: `cancelled:${next.last_cancelled_id}`,
      properties: { ...common, session_date: next.last_cancelled_date! },
    });
  }
  return events;
}

/** Stable text of a state, to tell whether anything changed. */
export function stateKey(state: ClientState): string {
  return JSON.stringify(Object.keys(state).sort().map((k) => [k, (state as unknown as Record<string, unknown>)[k]]));
}

/**
 * What to send this run: every client whose state differs from what Klaviyo
 * was last sent, up to `max`. Clients with something that happened go first,
 * so a backlog of plain profile updates never delays an event.
 */
export function planSync(states: Map<string, ClientState>, stored: Map<string, ClientState>, now: number, max: number): Plan {
  const changed: PlannedUpdate[] = [];
  let unchanged = 0;
  for (const [email, state] of states) {
    const prev = stored.get(email) ?? null;
    if (prev && stateKey(prev) === stateKey(state)) {
      unchanged++;
      continue;
    }
    changed.push({ email, state, isNew: !prev, events: eventsBetween(email, prev, state, now) });
  }
  changed.sort((a, b) => b.events.length - a.events.length || a.email.localeCompare(b.email));
  const updates = changed.slice(0, Math.max(0, max));
  return { updates, waiting: changed.length - updates.length, unchanged };
}

/** The profile properties Klaviyo holds for a client. */
export function profileProperties(email: string, state: ClientState): Record<string, string | number | boolean | null> {
  return {
    hub_sessions_completed: state.sessions_completed,
    hub_last_session_date: state.last_session_date,
    hub_therapist_first_name: state.therapist_first_name,
    hub_service: state.service,
    hub_next_session_booked: state.next_session_booked,
    hub_next_session_date: state.next_session_date,
    hub_has_portal_account: state.has_portal_account,
    hub_bundle_sessions_left: state.bundle_sessions_left,
    hub_bundle_name: state.bundle_name,
    hub_bundle_expires_on: state.bundle_expires_on,
    hub_not_continuing: state.not_continuing,
    hub_unsubscribed: state.unsubscribed,
    hub_stage: state.stage ?? null,
    hub_intro_call_date: state.intro_call_date ?? null,
    hub_signup_url: state.has_portal_account ? null : signupUrl(email),
    hub_book_url: `${HUB_URL}/sessions`,
  };
}

/** Body for Klaviyo's create-or-update profile call. */
export function klaviyoProfileBody(email: string, state: ClientState): unknown {
  return {
    data: {
      type: "profile",
      attributes: {
        email,
        ...(state.first_name ? { first_name: state.first_name } : {}),
        properties: profileProperties(email, state),
      },
    },
  };
}

/** Body for Klaviyo's create event call. */
export function klaviyoEventBody(email: string, event: PlannedEvent, now: number): unknown {
  return {
    data: {
      type: "event",
      attributes: {
        properties: event.properties,
        time: new Date(now).toISOString(),
        unique_id: event.uniqueId,
        metric: { data: { type: "metric", attributes: { name: event.metric } } },
        profile: { data: { type: "profile", attributes: { email } } },
      },
    },
  };
}

/** A made-up client and one of each event, for building the flows in Klaviyo. */
export function sampleUpdate(email: string, now: number): PlannedUpdate {
  const state: ClientState = {
    first_name: "Aoife",
    sessions_completed: 4,
    last_session_id: 0,
    last_session_date: dublinDate(now - DAY_MS),
    therapist_first_name: "Sarah",
    service: "individual",
    next_session_booked: false,
    next_session_id: null,
    next_session_date: null,
    has_portal_account: false,
    bundle_sessions_left: 3,
    bundle_code: "SAMPLE",
    bundle_name: "6 x Individual Therapy",
    bundle_expires_on: dublinDate(now + 30 * DAY_MS),
    not_continuing: false,
    unsubscribed: false,
    stage: "first_done",
    intro_call_date: dublinDate(now - 14 * DAY_MS),
    intro_missed_id: null,
    quoted_id: null,
    last_cancelled_id: null,
    last_cancelled_date: null,
  };
  const common = { sessions_completed: 4, next_session_booked: false, has_portal_account: false, bundle_sessions_left: 3, test: true };
  const events: PlannedEvent[] = [
    { metric: METRICS.session_completed, uniqueId: `test:completed:${now}`, properties: { ...common, session_number: 4, session_date: state.last_session_date!, therapist_first_name: "Sarah", service: "individual" } },
    { metric: METRICS.session_booked, uniqueId: `test:booked:${now}`, properties: { ...common, session_date: dublinDate(now + 7 * DAY_MS) } },
    { metric: METRICS.account_created, uniqueId: `test:account:${now}`, properties: common },
    { metric: METRICS.bundle_used_up, uniqueId: `test:usedup:${now}`, properties: { ...common, bundle_name: "6 x Individual Therapy" } },
    { metric: METRICS.intro_missed, uniqueId: `test:missed:${now}`, properties: common },
    { metric: METRICS.quoted, uniqueId: `test:quoted:${now}`, properties: common },
    { metric: METRICS.session_cancelled, uniqueId: `test:cancelled:${now}`, properties: { ...common, session_date: dublinDate(now + 2 * DAY_MS) } },
  ];
  return { email, state, isNew: true, events };
}

/** "ao***@gmail.com": enough to recognise a row in a log, not the address. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}***@${domain ?? ""}`;
}

/** Parses the Bundles snapshot's rows, dropping anything malformed. */
export function parseBundleRows(raw: unknown): BundleInput[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  const rows: BundleInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.code !== "string" || typeof r.remainingCredits !== "number") continue;
    rows.push({
      code: r.code,
      email: text(r.email),
      name: text(r.name),
      bundleName: text(r.bundleName) ?? "your bundle",
      totalCredits: typeof r.totalCredits === "number" ? r.totalCredits : null,
      remainingCredits: r.remainingCredits,
      expiresAt: text(r.expiresAt),
    });
  }
  return rows;
}

/** Reads a stored state back, or null if it isn't one (older shape, bad row). */
export function parseStoredState(raw: unknown): ClientState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.sessions_completed !== "number" || typeof r.next_session_booked !== "boolean") return null;
  if (typeof r.has_portal_account !== "boolean" || typeof r.bundle_sessions_left !== "number") return null;
  return r as unknown as ClientState;
}
