// Admin > Email, "After a first session": the bookings after the email
// (admin-hub-emails { action: "first_session" }, rules in
// supabase/functions/admin-hub-emails/firstSession.ts). The wording here must
// match those rules.

import type { FirstSessionBookings } from "../../supabase/functions/admin-hub-emails/firstSession.ts";
import { formatCount, percent } from "./hubEmailStats";

export type { FirstSessionBookings };

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** Checks the function's answer; null if it isn't the expected shape. */
export function parseFirstSessionBookings(raw: unknown): FirstSessionBookings | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const e = r.email as Record<string, unknown> | undefined;
  const h = r.holdout as Record<string, unknown> | undefined;
  if (!e || !h || typeof e !== "object" || typeof h !== "object") return null;
  const email = {
    clients: num(e.clients),
    booked: num(e.booked),
    waiting: num(e.waiting),
    viaLinks: num(e.viaLinks),
    sameTherapist: num(e.sameTherapist),
    untagged: num(e.untagged),
  };
  const holdout = { clients: num(h.clients), booked: num(h.booked), waiting: num(h.waiting) };
  const failed = num(r.failed);
  const outcomeDays = num(r.outcomeDays);
  const minToCompare = num(r.minToCompare);
  if ([...Object.values(email), ...Object.values(holdout), failed, outcomeDays, minToCompare].some((v) => v === null)) {
    return null;
  }
  if (typeof r.linksTaggedFrom !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.linksTaggedFrom)) return null;
  const dataAsOf = typeof r.dataAsOf === "string" && Number.isFinite(Date.parse(r.dataAsOf)) ? r.dataAsOf : null;
  return {
    email: email as FirstSessionBookings["email"],
    holdout: holdout as FirstSessionBookings["holdout"],
    failed: failed!,
    outcomeDays: outcomeDays!,
    linksTaggedFrom: r.linksTaggedFrom,
    minToCompare: minToCompare!,
    dataAsOf,
  };
}

const people = (n: number) => `${formatCount(n)} ${n === 1 ? "person" : "people"}`;

export interface BookingFigure {
  label: string;
  value: string;
  hint: string;
}

const day = new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "19 Dec 2026" from "2026-12-19". */
export const taggedFromLabel = (date: string) => day.format(new Date(`${date}T00:00:00Z`));

/** The four figures on the card. */
export function bookingFigures(b: FirstSessionBookings): BookingFigure[] {
  const soFar = (g: { waiting: number }) => (g.waiting > 0 ? " so far" : "");
  const linksHint =
    b.email.untagged > 0 && b.email.untagged === b.email.clients
      ? `counted for emails from ${taggedFromLabel(b.linksTaggedFrom)}`
      : "booked from a link in the email";
  return [
    {
      label: "Booked again",
      value: formatCount(b.email.booked),
      hint:
        b.email.clients > 0
          ? `${percent(b.email.booked, b.email.clients)} of ${people(b.email.clients)}${soFar(b.email)}`
          : "no one in these dates yet",
    },
    { label: "Through the email", value: formatCount(b.email.viaLinks), hint: linksHint },
    { label: "Same therapist", value: formatCount(b.email.sameTherapist), hint: "as their first session" },
    {
      label: "Without the email",
      value: percent(b.holdout.booked, b.holdout.clients),
      hint:
        b.holdout.clients > 0
          ? `${formatCount(b.holdout.booked)} of ${people(b.holdout.clients)} booked again${soFar(b.holdout)}`
          : "no one in this group yet",
    },
  ];
}

/** Whole percentage points between two rates, e.g. "+12 points". */
function points(a: number, b: number): string {
  const diff = Math.round(a * 100) - Math.round(b * 100);
  if (diff === 0) return "the same";
  return `${diff > 0 ? "+" : "-"}${Math.abs(diff)} ${Math.abs(diff) === 1 ? "point" : "points"}`;
}

/** The plain-English lines under the figures. */
export function bookingLines(b: FirstSessionBookings): string[] {
  const lines: string[] = [];
  const days = b.outcomeDays;
  if (b.email.clients === 0) {
    lines.push("No one has been sent this email in these dates yet.");
  } else {
    lines.push(
      `Booked again: booked their next paid session within ${days} days of the email, any way (the hub, the website or the care team). Cancelled bookings don't count.`,
    );
  }
  if (b.email.waiting > 0) {
    lines.push(
      `${people(b.email.waiting)} who got it ${b.email.waiting === 1 ? "is" : "are"} still inside their ${days} days.`,
    );
  }
  const enough = b.email.clients >= b.minToCompare && b.holdout.clients >= b.minToCompare;
  if (enough) {
    const withEmail = b.email.booked / b.email.clients;
    const without = b.holdout.booked / b.holdout.clients;
    lines.push(
      `With the email ${percent(b.email.booked, b.email.clients)} booked again, without it ${percent(b.holdout.booked, b.holdout.clients)}: ${points(withEmail, without)}. That gap is what the email made happen; the rest would have booked anyway.`,
    );
  } else {
    lines.push(
      `Some people would have booked anyway. The 1 in 5 who get no email show how many: once each group has ${b.minToCompare} people (about 8 weeks), the gap between them is what the email made happen.`,
    );
  }
  if (b.email.untagged > 0 && b.email.untagged < b.email.clients) {
    lines.push(
      `"Through the email" counts emails sent from ${taggedFromLabel(b.linksTaggedFrom)}. The links in the ${formatCount(b.email.untagged)} sent before then weren't tagged, so those bookings can't be traced to them.`,
    );
  }
  if (b.failed > 0) {
    lines.push(`${formatCount(b.failed)} more ${b.failed === 1 ? "wasn't" : "weren't"} sent, so ${b.failed === 1 ? "isn't" : "aren't"} counted.`);
  }
  return lines;
}
