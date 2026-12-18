// The admin Revenue page: Stripe revenue less refunds, new clients against
// recurring, this month so far, its run rate and the monthly target. The
// figures come from admin-analytics?action=revenue (rules in
// supabase/functions/admin-analytics/revenue.ts).

import type { DateRangeValue } from "@/lib/datePresets";
import type { Tone } from "@/components/admin/analytics/chartStyle";
import {
  MONTHLY_TARGET,
  type RevenueMonth,
  type RevenueReport,
  type RevenueTotals,
  type ThisMonth,
} from "../../supabase/functions/admin-analytics/revenue.ts";

export type { RevenueMonth, RevenueTotals, ThisMonth };
export { MONTHLY_TARGET };

export interface RevenueResponse extends RevenueReport {
  generatedAt: string;
  payments: {
    /** When the Stripe copy was last refreshed. */
    lastRefreshedAt: string;
    /** Payments before this aren't copied yet; null once the history is complete. */
    copiedFrom: string | null;
    refundsIncluded: boolean;
  };
}

/** False for a response from a function deployed before the Revenue page. */
export function isRevenueResponse(value: unknown): value is RevenueResponse {
  const v = value as Partial<RevenueResponse> | null;
  return !!v && !!v.thisMonth && Array.isArray(v.months) && !!v.totals && typeof v.target === "number";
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
  const percent = previous > 0 ? ` (${sign}${Math.abs(Math.round((diff / previous) * 100))}%)` : "";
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

/** "December" or "December 2025". */
export function monthName(month: string, withYear = false): string {
  return new Date(`${month}T12:00:00Z`).toLocaleDateString("en-IE", {
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/** "Dec 25" for chart labels. */
export function shortMonth(month: string): string {
  const d = new Date(`${month}T12:00:00Z`);
  return `${d.toLocaleDateString("en-IE", { month: "short", timeZone: "UTC" })} ${String(d.getUTCFullYear()).slice(2)}`;
}

/** "1–18 Nov" for a same-point comparison. */
export function samePointLabel(month: string, today: string): string {
  const day = Number(today.slice(8, 10));
  const d = new Date(`${month}T12:00:00Z`);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const short = d.toLocaleDateString("en-IE", { month: "short", timeZone: "UTC" });
  return `1–${Math.min(day, last)} ${short}${month.slice(0, 4) !== today.slice(0, 4) ? ` ${month.slice(0, 4)}` : ""}`;
}

/** Where the month stands against the target, in words. */
export function targetStatus(m: ThisMonth): { text: string; tone: Tone } {
  if (m.soFar.total >= m.target) return { text: `Target reached: ${euros(m.soFar.total - m.target)} over`, tone: "up" };
  const gap = m.runRate.total - m.target;
  if (gap >= 0) return { text: `On pace to beat the target by ${euros(gap)}`, tone: "up" };
  return { text: `On pace to miss the target by ${euros(-gap)}`, tone: "down" };
}

export interface ChartRow {
  month: string;
  label: string;
  new: number;
  recurring: number;
  unmatched: number;
  /** This month only: what the run rate adds on top of so far. */
  projected: number;
  total: number;
  complete: boolean;
}

/** The month-by-month chart: each month's split, this month with its run rate on top. */
export function chartRows(months: RevenueMonth[], current: ThisMonth): ChartRow[] {
  return months.map((m) => ({
    month: m.month,
    label: shortMonth(m.month),
    new: m.totals.new,
    recurring: m.totals.recurring,
    unmatched: m.totals.unmatched,
    projected: m.complete ? 0 : Math.max(Math.round(current.runRate.total - m.totals.total), 0),
    total: m.totals.total,
    complete: m.complete,
  }));
}

/** Complete months at or over the target, of the complete months shown. */
export function monthsAtTarget(months: RevenueMonth[], target: number): { hit: number; of: number } {
  const done = months.filter((m) => m.complete);
  return { hit: done.filter((m) => m.totals.total >= target).length, of: done.length };
}

export const GROUP_LABELS: Record<"new" | "recurring" | "unmatched", string> = {
  new: "New clients",
  recurring: "Recurring",
  unmatched: "Not matched to a client",
};
