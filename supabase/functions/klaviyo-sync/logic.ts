// Pure rules for klaviyo-sync: which "signal" (a Klaviyo event) each client is
// due today. The hub decides everything (who, which step, when to stop);
// Klaviyo only sends the email that matches the signal's `step`. That keeps
// the exit rules in one tested place: a client who books, uses their credits
// or creates an account simply stops getting signals.
//
// Three flows (docs/KLAVIYO_SYNC.md has the emails behind each step):
//   1. Next session not booked   1A 1B 1E (sessions 1-2), 1C 1D 1E (3-5), 1F (6+)
//   2. Bundle                    2A 2B 2C (expiring), 2D (all sessions used)
//   3. Portal account missing    3A 3B 3C
//
// No Deno or network imports, so it runs under Vitest (logic.test.ts).

import { dublinDate } from "../admin-analytics/logic.ts";

export const DAY_MS = 86_400_000;

export type SignalType = "next_session" | "bundle" | "portal";
export const ALL_SIGNALS: SignalType[] = ["next_session", "bundle", "portal"];

export const METRICS = {
  next_session: "Fettle Next Session Not Booked",
  bundle_expiring: "Fettle Bundle Expiring",
  bundle_completed: "Fettle Bundle Completed",
  portal: "Fettle Portal Account Missing",
} as const;

/** Most signals one run sends. KLAVIYO_SYNC_MAX can lower it, never raise it. */
export const MAX_SIGNALS_CEILING = 100;
/** Days between any two signals to the same person, across all flows. */
export const GAP_DAYS = 5;
/** A step can still be sent this many days after its day (weekends, the gap rule). */
export const STEP_WINDOW_DAYS = 6;

const HUB_URL = "https://my.fettle.ie";

export interface RunConfig {
  live: boolean;
  signals: Set<SignalType>;
  max: number;
}

// Fails safe, like portal-adoption-emails: dry run unless the live flag is
// exactly "true"; unknown signal names are dropped; the cap can only go down.
export function readConfig(env: (name: string) => string | undefined): RunConfig {
  const listed = (env("KLAVIYO_SYNC_SIGNALS") ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const signals = new Set<SignalType>(
    listed.length === 0 ? ALL_SIGNALS : listed.filter((s): s is SignalType => ALL_SIGNALS.includes(s as SignalType))
  );
  const raw = (env("KLAVIYO_SYNC_MAX") ?? "").trim();
  const parsed = /^\d+$/.test(raw) ? Number(raw) : MAX_SIGNALS_CEILING;
  return {
    live: env("KLAVIYO_SYNC_LIVE") === "true",
    signals,
    max: Math.min(parsed, MAX_SIGNALS_CEILING),
  };
}

/** A therapy session from the Acuity copy (not cancelled). */
export interface SessionInput {
  id: number;
  customerKey: string;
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
  lastSessionAt: string | null;
  nextSessionAt: string | null;
}

/** A signal already sent (klaviyo_signals). */
export interface SentSignal {
  email: string;
  dedupeKey: string;
  step: string;
  sentAt: number;
}

export interface PlannedSignal {
  type: SignalType;
  metric: string;
  step: string;
  email: string;
  firstName: string | null;
  customerKey: string;
  /** Unique per client, step and occasion: the same one is never sent twice. */
  dedupeKey: string;
  /** Event properties: what the email shows. */
  properties: Record<string, string | number | boolean>;
  /** Profile properties, kept up to date for segments and reports. */
  profile: Record<string, string | number | boolean>;
}

export interface PlanInput {
  now: number;
  sessions: SessionInput[];
  bundles: BundleInput[];
  /** Normalised emails with a hub account. */
  portalEmails: Set<string>;
  /** Unsubscribed, bounced or complained (email_suppressions). */
  suppressed: Set<string>;
  /** Customer keys staff marked Not continuing. */
  notContinuing: Set<string>;
  /** Emails the hub's own portal invitation went to in the last 14 days. */
  recentlyInvited: Set<string>;
  sent: SentSignal[];
  config: Pick<RunConfig, "signals" | "max">;
}

export interface Plan {
  signals: PlannedSignal[];
  /** Why clients who were due something got nothing, as counts. */
  held: { gap: number; overMax: number; suppressed: number; notContinuing: number };
}

const emailOfKey = (key: string) => (key.startsWith("email:") ? key.slice(6) : null);

const dayNumber = (ms: number) => Math.round(Date.parse(`${dublinDate(ms)}T00:00:00Z`) / DAY_MS);
/** Whole Dublin calendar days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: number, to: number) => dayNumber(to) - dayNumber(from);

const inWindow = (days: number, start: number) => days >= start && days <= start + STEP_WINDOW_DAYS;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "8 January 2027", the Dublin date. */
export function longDate(ms: number): string {
  const day = dublinDate(ms);
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
}

/** "Sarah" from the calendar "Sarah Murphy"; null when there is no usable name. */
export function therapistFirstName(calendar: string | null): string | null {
  const first = (calendar ?? "").trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}'’-]{2,}$/u.test(first) ? first : null;
}

/** The next-session step due after `completed` sessions, `days` since the last one. */
export function nextSessionStep(completed: number, days: number): { step: string; track: string } | null {
  if (completed <= 0) return null;
  if (completed >= 6) return inWindow(days, 10) ? { step: "1F", track: "established" } : null;
  // Session-1 clients get the live "Completed their first session" emails on
  // days 1, 2 and 5, so their steps start three days later.
  const offset = completed === 1 ? 3 : 0;
  const early = completed <= 2;
  const track = early ? "early" : "building";
  if (inWindow(days, 7 + offset)) return { step: early ? "1A" : "1C", track };
  if (inWindow(days, 14 + offset)) return { step: early ? "1B" : "1D", track };
  if (inWindow(days, 28 + offset)) return { step: "1E", track };
  return null;
}

/** The expiry step for a bundle with credits left and `days` until it expires. */
export function bundleExpiryStep(days: number): string | null {
  if (days >= 15 && days <= 30) return "2A";
  if (days >= 6 && days <= 14) return "2B";
  if (days >= 1 && days <= 5) return "2C";
  return null;
}

export function signupUrl(email: string, step: string): string {
  const params = new URLSearchParams({
    email,
    utm_source: "klaviyo",
    utm_medium: "email",
    utm_campaign: "portal_account",
    utm_content: step,
  });
  return `${HUB_URL}/signup?${params.toString()}`;
}

interface Client {
  key: string;
  email: string;
  firstName: string | null;
  completed: SessionInput[];
  upcoming: SessionInput[];
  bundles: BundleInput[];
}

/**
 * Today's signals. At most one per client: bundle first, then next session,
 * then portal account. Nobody suppressed or marked Not continuing gets any,
 * and nobody gets two within GAP_DAYS.
 */
export function planSignals(input: PlanInput): Plan {
  const { now, config } = input;
  const held = { gap: 0, overMax: 0, suppressed: 0, notContinuing: 0 };

  const clients = new Map<string, Client>();
  const clientFor = (email: string, key: string): Client => {
    let client = clients.get(email);
    if (!client) {
      client = { key, email, firstName: null, completed: [], upcoming: [], bundles: [] };
      clients.set(email, client);
    }
    return client;
  };

  for (const session of [...input.sessions].sort((a, b) => a.at - b.at || a.id - b.id)) {
    const email = emailOfKey(session.customerKey);
    if (!email) continue; // no email, nothing to send to
    const client = clientFor(email, session.customerKey);
    if (session.at < now) client.completed.push(session);
    else client.upcoming.push(session);
    if (session.firstName?.trim()) client.firstName = session.firstName.trim();
  }
  for (const bundle of input.bundles) {
    const email = (bundle.email ?? "").trim().toLowerCase();
    if (!email) continue;
    const client = clientFor(email, `email:${email}`);
    client.bundles.push(bundle);
    if (!client.firstName && bundle.name?.trim()) client.firstName = bundle.name.trim().split(/\s+/)[0];
  }

  const sentKeys = new Set(input.sent.map((s) => s.dedupeKey));
  const sentByEmail = new Map<string, SentSignal[]>();
  for (const sent of input.sent) {
    const list = sentByEmail.get(sent.email);
    if (list) list.push(sent);
    else sentByEmail.set(sent.email, [sent]);
  }

  const signals: PlannedSignal[] = [];

  for (const client of [...clients.values()].sort((a, b) => a.email.localeCompare(b.email))) {
    const last = client.completed[client.completed.length - 1];
    const next = client.upcoming[0];
    const creditsLeft = client.bundles
      .filter((b) => !b.expiresAt || Date.parse(b.expiresAt) > now)
      .reduce((sum, b) => sum + Math.max(0, b.remainingCredits), 0);
    const hasAccount = input.portalEmails.has(client.email);
    const earlier = sentByEmail.get(client.email) ?? [];

    const profile: PlannedSignal["profile"] = {
      hub_sessions_completed: client.completed.length,
      hub_next_session_booked: !!next,
      hub_has_portal_account: hasAccount,
      hub_bundle_sessions_left: creditsLeft,
    };
    if (last) profile.hub_last_session_date = dublinDate(last.at);

    const make = (
      type: SignalType,
      metric: string,
      step: string,
      dedupeKey: string,
      properties: PlannedSignal["properties"]
    ): PlannedSignal => ({
      type,
      metric,
      step,
      email: client.email,
      firstName: client.firstName,
      customerKey: client.key,
      dedupeKey,
      properties: { step, ...properties },
      profile,
    });

    const candidates: PlannedSignal[] = [];

    // 2. Bundles: the one expiring soonest first, then one just completed.
    if (config.signals.has("bundle")) {
      const expiring = client.bundles
        .filter((b) => b.remainingCredits > 0 && b.expiresAt)
        .map((b) => ({ bundle: b, days: daysBetween(now, Date.parse(b.expiresAt!)) }))
        .filter((b) => bundleExpiryStep(b.days) !== null)
        .sort((a, b) => a.days - b.days)[0];
      if (expiring) {
        const step = bundleExpiryStep(expiring.days)!;
        candidates.push(
          make("bundle", METRICS.bundle_expiring, step, `bundle:${expiring.bundle.code}:${step}`, {
            bundle_name: expiring.bundle.bundleName,
            sessions_left: expiring.bundle.remainingCredits,
            expires_on: longDate(Date.parse(expiring.bundle.expiresAt!)),
            days_to_expiry: expiring.days,
            book_url: `${HUB_URL}/sessions`,
          })
        );
      }
      const done = client.bundles.find(
        (b) =>
          b.remainingCredits <= 0 &&
          (b.totalCredits ?? 0) > 0 &&
          !!b.lastSessionAt &&
          inWindow(daysBetween(Date.parse(b.lastSessionAt), now), 2)
      );
      // "What next?" only when nothing else is lined up.
      if (done && creditsLeft === 0 && !next) {
        candidates.push(
          make("bundle", METRICS.bundle_completed, "2D", `bundle:${done.code}:2D`, {
            bundle_name: done.bundleName,
            bundles_url: `${HUB_URL}/packages`,
            book_url: `${HUB_URL}/sessions`,
          })
        );
      }
    }

    // 1. Next session not booked.
    if (config.signals.has("next_session") && last && !next) {
      const days = daysBetween(last.at, now);
      const due = nextSessionStep(client.completed.length, days);
      // The bundle-savings email makes no sense for someone holding credits.
      if (due && !(due.step === "1B" && creditsLeft > 0)) {
        const therapist = therapistFirstName(last.calendar);
        candidates.push(
          make("next_session", METRICS.next_session, due.step, `next:${last.id}:${due.step}`, {
            track: due.track,
            session_number: client.completed.length,
            days_since_last_session: days,
            last_session_date: longDate(last.at),
            ...(therapist ? { therapist_first_name: therapist } : {}),
            ...(last.category ? { service: last.category } : {}),
            has_bundle_credits: creditsLeft > 0,
            book_url: `${HUB_URL}/sessions`,
            bundles_url: `${HUB_URL}/packages`,
            referrals_url: `${HUB_URL}/referrals`,
          })
        );
      }
    }

    // 3. Portal account missing: 3A after a session, then 3B and 3C by time.
    if (config.signals.has("portal") && last && !hasAccount && !input.recentlyInvited.has(client.email)) {
      const portalSent = (step: string) => earlier.find((s) => s.dedupeKey === `portal:${client.email}:${step}`);
      const a = portalSent("3A");
      const b = portalSent("3B");
      const c = portalSent("3C");
      let step: string | null = null;
      if (!a) step = inWindow(daysBetween(last.at, now), 2) ? "3A" : null;
      else if (!b) step = daysBetween(a.sentAt, now) >= 7 ? "3B" : null;
      else if (!c) step = daysBetween(b.sentAt, now) >= 14 ? "3C" : null;
      if (step) {
        candidates.push(
          make("portal", METRICS.portal, step, `portal:${client.email}:${step}`, {
            signup_url: signupUrl(client.email, step),
          })
        );
      }
    }

    const due = candidates.filter((c) => !sentKeys.has(c.dedupeKey));
    if (due.length === 0) continue;
    if (input.suppressed.has(client.email)) {
      held.suppressed++;
      continue;
    }
    if (input.notContinuing.has(client.key)) {
      held.notContinuing++;
      continue;
    }
    if (earlier.some((s) => daysBetween(s.sentAt, now) < GAP_DAYS)) {
      held.gap++;
      continue;
    }
    if (signals.length >= config.max) {
      held.overMax++;
      continue;
    }
    signals.push(due[0]);
  }

  return { signals, held };
}

/** The Klaviyo Events API body for a signal. `unique_id` makes a retry harmless. */
export function klaviyoEventBody(signal: PlannedSignal, now: number): unknown {
  return {
    data: {
      type: "event",
      attributes: {
        properties: signal.properties,
        time: new Date(now).toISOString(),
        unique_id: signal.dedupeKey,
        metric: { data: { type: "metric", attributes: { name: signal.metric } } },
        profile: {
          data: {
            type: "profile",
            attributes: {
              email: signal.email,
              ...(signal.firstName ? { first_name: signal.firstName } : {}),
              properties: signal.profile,
            },
          },
        },
      },
    },
  };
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
      lastSessionAt: text(r.lastSessionAt),
      nextSessionAt: text(r.nextSessionAt),
    });
  }
  return rows;
}

/**
 * One made-up signal per step for `email`, for building and testing the flows
 * in Klaviyo. Marked `test: true`; never recorded and never about a client.
 */
export function sampleSignals(email: string, now: number): PlannedSignal[] {
  const profile = {
    hub_sessions_completed: 4,
    hub_next_session_booked: false,
    hub_has_portal_account: false,
    hub_bundle_sessions_left: 3,
  };
  const expires = longDate(now + 30 * DAY_MS);
  const nextProps = (step: string, track: string, sessionNumber: number) => ({
    track,
    session_number: sessionNumber,
    days_since_last_session: 7,
    last_session_date: longDate(now - 7 * DAY_MS),
    therapist_first_name: "Sarah",
    service: "individual",
    has_bundle_credits: false,
    book_url: `${HUB_URL}/sessions`,
    bundles_url: `${HUB_URL}/packages`,
    referrals_url: `${HUB_URL}/referrals`,
    step,
  });
  const bundleProps = { bundle_name: "6 x Individual Therapy", book_url: `${HUB_URL}/sessions` };
  const list: Array<[SignalType, string, string, Record<string, string | number | boolean>]> = [
    ["next_session", METRICS.next_session, "1A", nextProps("1A", "early", 2)],
    ["next_session", METRICS.next_session, "1B", nextProps("1B", "early", 2)],
    ["next_session", METRICS.next_session, "1C", nextProps("1C", "building", 4)],
    ["next_session", METRICS.next_session, "1D", nextProps("1D", "building", 4)],
    ["next_session", METRICS.next_session, "1E", nextProps("1E", "building", 4)],
    ["next_session", METRICS.next_session, "1F", nextProps("1F", "established", 8)],
    ["bundle", METRICS.bundle_expiring, "2A", { ...bundleProps, sessions_left: 3, expires_on: expires, days_to_expiry: 30 }],
    ["bundle", METRICS.bundle_expiring, "2B", { ...bundleProps, sessions_left: 3, expires_on: expires, days_to_expiry: 14 }],
    ["bundle", METRICS.bundle_expiring, "2C", { ...bundleProps, sessions_left: 2, expires_on: expires, days_to_expiry: 5 }],
    ["bundle", METRICS.bundle_completed, "2D", { ...bundleProps, bundles_url: `${HUB_URL}/packages` }],
    ["portal", METRICS.portal, "3A", { signup_url: signupUrl(email, "3A") }],
    ["portal", METRICS.portal, "3B", { signup_url: signupUrl(email, "3B") }],
    ["portal", METRICS.portal, "3C", { signup_url: signupUrl(email, "3C") }],
  ];
  return list.map(([type, metric, step, properties]) => ({
    type,
    metric,
    step,
    email,
    firstName: "Aoife",
    customerKey: `email:${email}`,
    dedupeKey: `test:${step}:${now}`,
    properties: { ...properties, step, test: true },
    profile,
  }));
}
