// The admin Revenue page: net revenue (Stripe, less refunds and Stripe fees)
// for any dates, new clients against recurring, against the monthly target,
// with this month tracked live. The figures come from
// admin-analytics?action=revenue (rules in
// supabase/functions/admin-analytics/revenue.ts).

import type { DateRangeValue } from "@/lib/datePresets";
import type { Tone } from "@/components/admin/analytics/chartStyle";
import {
  MONTHLY_TARGET,
  type Grouping,
  type PeriodSummary,
  type RevenueBucket,
  type RevenueReport,
  type RevenueTotals,
  type ThisMonth,
} from "../../supabase/functions/admin-analytics/revenue.ts";

export type { Grouping, PeriodSummary, RevenueBucket, RevenueTotals, ThisMonth };
export { MONTHLY_TARGET };

export interface RevenueResponse extends RevenueReport {
  generatedAt: string;
  payments: {
    /** When the Stripe copy was last refreshed. */
    lastRefreshedAt: string;
    /** Payments before this aren't copied yet; null once the history is complete. */
    copiedFrom: string | null;
    refundsIncluded: boolean;
    /** False when the last Stripe copy couldn't read fees. */
    feesRead: boolean;
  };
}

/** False for a response from a function deployed before net revenue and the date picker. */
export function isRevenueResponse(value: unknown): value is RevenueResponse {
  const v = value as Partial<RevenueResponse> | null;
  return !!v && !!v.thisMonth && !!v.period && Array.isArray(v.buckets) && typeof v.target === "number";
}

/** admin-analytics query for the picked dates and comparison. */
export function revenueQuery(dates: DateRangeValue): string {
  const search = new URLSearchParams({ action: "revenue", from: dates.range.from, to: dates.range.to });
  if (dates.compare) {
    search.set("cfrom", dates.compare.range.from);
    search.set("cto", dates.compare.range.to);
  }
  return search.toString();
}

/** Even steps for a euro axis up to `top`: at most 6 gaps. */
export function axisTicks(top: number): number[] {
  const steps = [100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000];
  const step = steps.find((s) => top / s <= 6) ?? Math.ceil(top / 6 / 1_000_000) * 1_000_000;
  const gaps = Math.max(Math.ceil(top / step), 1);
  return Array.from({ length: gaps + 1 }, (_, i) => i * step);
}

/** Whole euros: "€26,627". */
export function euros(n: number): string {
  const rounded = Math.round(n);
  return `${rounded < 0 ? "−" : ""}€${Math.abs(rounded).toLocaleString("en-IE")}`;
}

/** "+€1,240 (+5%)" against the comparison; null without one. */
export function eurosChange(current: number, previous: number | null | undefined): string | null {
  if (previous === null || previous === undefined) return null;
  const diff = Math.round(current) - Math.round(previous);
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "±";
  // Under 1% gets a decimal, so a small change doesn't read as "−0%".
  const share = Math.abs((diff / previous) * 100);
  const shown = share >= 0.95 || diff === 0 ? String(Math.round(share)) : String(Math.max(Math.round(share * 10) / 10, 0.1));
  const percent = previous > 0 ? ` (${sign}${shown}%)` : "";
  return `${sign}€${Math.abs(diff).toLocaleString("en-IE")}${percent}`;
}

/** Green when revenue went up, red when it went down. */
export function revenueTone(current: number, previous: number | null | undefined): Tone {
  if (previous === null || previous === undefined || Math.round(current) === Math.round(previous)) return "neutral";
  return current > previous ? "up" : "down";
}

/** "1 client", "3 clients". */
export function count(n: number, word: string): string {
  return `${n.toLocaleString("en-IE")} ${word}${n === 1 ? "" : "s"}`;
}

/** Share as a whole percentage: "44%". */
export function percentOf(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–";
}

const utcDate = (day: string) => new Date(`${day}T12:00:00Z`);
const fmt = (day: string, options: Intl.DateTimeFormatOptions) =>
  utcDate(day).toLocaleDateString("en-IE", { ...options, timeZone: "UTC" }).replace(",", "");

/** "December" or "December 2025". */
export function monthName(month: string, withYear = false): string {
  return fmt(month, { month: "long", ...(withYear ? { year: "numeric" } : {}) });
}

/** "1–18 Dec 2026", "28 Nov – 4 Dec 2026", "1 Dec 2025 – 18 Dec 2026", "18 Dec 2026". */
export function rangeLabel(range: { from: string; to: string }): string {
  const { from, to } = range;
  if (from === to) return fmt(to, { day: "numeric", month: "short", year: "numeric" });
  const end = fmt(to, { day: "numeric", month: "short", year: "numeric" });
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))}–${end}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${fmt(from, { day: "numeric", month: "short" })} – ${end}`;
  return `${fmt(from, { day: "numeric", month: "short", year: "numeric" })} – ${end}`;
}

/** "1–18 Nov" for a same-point comparison. */
export function samePointLabel(month: string, today: string): string {
  const day = Number(today.slice(8, 10));
  const d = utcDate(month);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const short = fmt(month, { month: "short" });
  return `1–${Math.min(day, last)} ${short}${month.slice(0, 4) !== today.slice(0, 4) ? ` ${month.slice(0, 4)}` : ""}`;
}

/** Where this month stands against the target, in words. */
export function targetStatus(m: ThisMonth): { text: string; tone: Tone } {
  if (m.soFar.net >= m.target) return { text: `Target reached: ${euros(m.soFar.net - m.target)} over`, tone: "up" };
  const gap = m.runRate.net - m.target;
  if (gap >= 0) return { text: `On pace to beat the target by ${euros(gap)}`, tone: "up" };
  return { text: `On pace to miss the target by ${euros(-gap)}`, tone: "down" };
}

/** Where picked dates stand against their target (so far, for dates still going). */
export function periodStatus(p: PeriodSummary): { text: string; tone: Tone } {
  const goal = p.targetByNow;
  if (!(goal > 0)) return { text: "Not started yet", tone: "neutral" };
  const gap = p.totals.net - goal;
  const sofar = p.targetByNow < p.target ? " so far" : "";
  if (gap >= 0) return { text: `${euros(gap)} over the target${sofar}`, tone: "up" };
  return { text: `${euros(-gap)} short of the target${sofar}`, tone: "down" };
}

/** A bucket's label on the chart: "Mon 15", "w/c 1 Dec", "Dec 26". */
export function bucketLabel(bucket: RevenueBucket, grouping: Grouping): string {
  if (grouping === "day") return fmt(bucket.start, { weekday: "short", day: "numeric" });
  if (grouping === "week") return `w/c ${fmt(bucket.start, { day: "numeric", month: "short" })}`;
  const d = utcDate(bucket.start);
  return `${fmt(bucket.start, { month: "short" })} ${String(d.getUTCFullYear()).slice(2)}`;
}

/** A bucket in full for the tooltip and table: "Mon 15 Dec 2026", "1–7 Dec 2026", "December 2026". */
export function bucketTitle(bucket: RevenueBucket, grouping: Grouping): string {
  if (grouping === "day") return fmt(bucket.start, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (grouping === "month") {
    const whole = bucket.start.endsWith("-01") && Number(bucket.end.slice(8, 10)) === new Date(Date.UTC(Number(bucket.end.slice(0, 4)), Number(bucket.end.slice(5, 7)), 0)).getUTCDate();
    // A whole month, or the month still going from its 1st ("December 2026 so far").
    if (whole || (bucket.start.endsWith("-01") && !bucket.complete)) return monthName(bucket.start, true);
  }
  return rangeLabel({ from: bucket.start, to: bucket.end });
}

export const GROUPING_NAMES: Record<Grouping, string> = { day: "Day by day", week: "Week by week", month: "Month by month" };

export interface ChartRow {
  key: string;
  label: string;
  new: number;
  recurring: number;
  unmatched: number;
  /** The week or month still going: what it adds by its end at this pace. */
  projected: number;
  net: number;
  /** The target the bar is set against: the whole week or month for one still going. */
  target: number;
  complete: boolean;
  bucket: RevenueBucket;
}

export function chartRows(buckets: RevenueBucket[], grouping: Grouping): ChartRow[] {
  return buckets.map((b) => ({
    key: b.start,
    label: bucketLabel(b, grouping),
    // Bars can't go below zero; a fee on a refunded payment shows in the table.
    new: Math.max(b.totals.new, 0),
    recurring: Math.max(b.totals.recurring, 0),
    unmatched: Math.max(b.totals.unmatched, 0),
    projected: Math.round(b.projected),
    net: b.totals.net,
    target: b.projected > 0 ? b.fullTarget : b.target,
    complete: b.complete,
    bucket: b,
  }));
}

/** Complete buckets at or over their target, of the complete buckets. */
export function bucketsAtTarget(buckets: RevenueBucket[]): { hit: number; of: number } {
  const done = buckets.filter((b) => b.complete);
  return { hit: done.filter((b) => b.totals.net >= b.target).length, of: done.length };
}

export const GROUP_LABELS: Record<"new" | "recurring" | "unmatched", string> = {
  new: "New clients",
  recurring: "Recurring",
  unmatched: "Not matched to a client",
};
