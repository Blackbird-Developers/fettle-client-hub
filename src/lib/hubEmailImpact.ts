// Impact of each hub email, from admin_hub_email_impact: of the people who got
// an email, how many then did what it is for (paid, bought a bundle, signed
// in, kept the session...). It counts what happened after the email, not what
// the email caused. The rules live in the migration
// (20261214160000_hub_email_impact.sql); the wording here must match them.

import { formatCount, percent } from "./hubEmailStats";

export type ImpactUnit = "people" | "bookings";

export interface HubEmailImpact {
  /** Counted once per person, or per booking for booking emails. */
  unit: ImpactUnit;
  /** Days after the (last) email that count; null = until the session. */
  windowDays: number | null;
  /** Settled: did it, or their time is up. The rate's denominator. */
  counted: number;
  /** Did it. */
  done: number;
  /** Not yet, and still inside their window (or the session is still to come). */
  waiting: number;
  /** Booking emails whose booking isn't in Acuity's copy. */
  unmatched: number;
  /** Payments and bookings are counted up to here. */
  dataAsOf: string | null;
}

export interface HubEmailImpactRow {
  email_type: string;
  unit: string;
  window_days: number | null;
  counted: number | string;
  done: number | string;
  waiting: number | string;
  unmatched: number | string;
  data_as_of: string | null;
}

const num = (value: number | string | null | undefined) => Number(value ?? 0) || 0;

export function toImpact(row: HubEmailImpactRow): HubEmailImpact {
  return {
    unit: row.unit === "bookings" ? "bookings" : "people",
    windowDays: row.window_days == null ? null : num(row.window_days),
    counted: num(row.counted),
    done: num(row.done),
    waiting: num(row.waiting),
    unmatched: num(row.unmatched),
    dataAsOf: row.data_as_of,
  };
}

export function impactByType(rows: HubEmailImpactRow[]): Map<string, HubEmailImpact> {
  return new Map(rows.map((row) => [row.email_type, toImpact(row)]));
}

const within = (days: number | null) => (days === 1 ? "within a day" : `within ${days} days`);

/** What counts as "did it", per email type the database measures. */
const GOALS: Record<string, (days: number | null) => string> = {
  payment_reminder: (days) => `paid for a session ${within(days)}`,
  bundle_low: (days) => `bought a bundle ${within(days)}`,
  bundle_used_up: (days) => `bought a bundle or paid for a session ${within(days)}`,
  password_reset: () => "signed in afterwards",
  therapist_setup: () => "signed in afterwards",
  chat_reply: (days) => `wrote back in the chat or booked ${within(days)}`,
  portal_invite_clients: (days) => `created an account ${within(days)}`,
  portal_invite_enquiries: (days) => `created an account ${within(days)}`,
  booking_confirmed_card: () => "the session went ahead",
  booking_confirmed_referral: () => "the session went ahead",
  booking_confirmed_bundle: () => "the session went ahead",
  session_moved: () => "their next session went ahead",
};

/** The default window per type, for describing an email before it has figures. */
const DEFAULT_WINDOW: Record<string, number | null> = {
  payment_reminder: 3,
  bundle_low: 30,
  bundle_used_up: 30,
  password_reset: 1,
  therapist_setup: 7,
  chat_reply: 7,
  portal_invite_clients: 14,
  portal_invite_enquiries: 14,
};

/** Why an email has no impact figure. */
export const NOT_MEASURED: Record<string, string> = {
  chat_alert: "Impact isn't measured for staff alerts: the email doesn't record which chat it was about.",
  bundle_code_refused: "Impact isn't measured for staff alerts: the email doesn't record which client it was about.",
  receipt: "Impact isn't measured for receipts: the client has already paid, so there's nothing the email asks them to do.",
  checkin:
    "Impact is on the Not booked back page instead: it compares how many clients booked again after a check-in with the 1 in 5 who got none.",
  first_session:
    "Impact isn't shown here: it is measured by comparing second sessions booked within 30 days by new clients who got this email with the 1 in 5 who got none, read after 8 weeks.",
};

export const isMeasured = (type: string) => type in GOALS;

/** "paid for a session within 3 days", or null if the type isn't measured. */
export function impactGoal(type: string, impact?: HubEmailImpact): string | null {
  const goal = GOALS[type];
  if (!goal) return null;
  return goal(impact ? impact.windowDays : (DEFAULT_WINDOW[type] ?? null));
}

/** The rate over settled people or bookings: "59%", or "n/a" with none settled. */
export const impactRate = (impact: HubEmailImpact) => percent(impact.done, impact.counted);

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

/** The plain-English lines under an impact figure. */
export function impactLines(type: string, impact: HubEmailImpact): string[] {
  const lines: string[] = [];
  if (impact.unit === "bookings") {
    const noun = type === "session_moved" ? ["moved session", "moved sessions"] : ["booked session", "booked sessions"];
    if (impact.counted > 0) {
      lines.push(`${formatCount(impact.done)} of ${plural(impact.counted, noun[0], noun[1])} went ahead.`);
    }
    if (impact.waiting > 0) {
      lines.push(`${plural(impact.waiting, "session is", "sessions are")} still to come.`);
    }
    if (impact.unmatched > 0) {
      lines.push(`${plural(impact.unmatched, "booking", "bookings")} couldn't be found in Acuity's copy yet.`);
    }
  } else {
    if (impact.counted > 0) {
      const goal = impactGoal(type, impact) ?? "did it";
      lines.push(`${formatCount(impact.done)} of ${plural(impact.counted, "person", "people")} ${goal}.`);
    }
    if (impact.waiting > 0) {
      const time = impact.windowDays === 1 ? "day" : `${impact.windowDays} days`;
      lines.push(`${plural(impact.waiting, "more person is", "more people are")} still inside the ${time}.`);
    }
  }
  if (lines.length === 0) lines.push("No one to count yet.");
  return lines;
}
