// Front-end helpers for the date picker on the admin work-list pages that
// read live from Acuity (Hot leads, Psychiatry, Assessments, Portal adoption):
// the admin-analytics?action=periods query for their "in this period"
// figures, and the live window their lists cover. The figures themselves come
// from supabase/functions/admin-analytics/worklists.ts.

import type {
  AdoptionJoins,
  AdoptionPeriodTotals,
  ClinicalPeriodTotals,
  LeadPeriodTotals,
  PeriodsParams,
  Worklist,
} from "../../supabase/functions/admin-analytics/worklists.ts";
import { type BoardComparison, comparisonQuery } from "./adminAnalytics";
import { type DayRange, addDays, formatDay, rangeLength } from "./datePresets";

export interface PeriodTotalsByList {
  leads: LeadPeriodTotals;
  clinical: ClinicalPeriodTotals;
  adoption: AdoptionPeriodTotals;
}

export interface PeriodsResponse<L extends Worklist = Worklist> {
  generatedAt: string;
  data: { lastRefreshedAt: string };
  params: PeriodsParams;
  totals: PeriodTotalsByList[L];
  compare: PeriodTotalsByList[L];
  /** Portal adoption only: new hub accounts per day. Missing from an
   *  admin-analytics deployed before the chart was added. */
  joins?: AdoptionJoins;
}

/** The admin-analytics query for a page's period figures. */
export function periodsQuery(list: Worklist, range: DayRange, compare: BoardComparison): string {
  return new URLSearchParams({ action: "periods", list, from: range.from, to: range.to, ...comparisonQuery(compare) }).toString();
}

/** An admin-analytics deployed before these figures answers with the
 *  Overview's numbers instead; this tells the two apart. */
export function isPeriodsResponse(value: unknown): value is PeriodsResponse {
  const v = value as Partial<PeriodsResponse> | null;
  return !!v && !!v.params && typeof (v.params as Partial<PeriodsParams>).list === "string" && !!v.totals && !!v.compare;
}

/** The first day a page's live list covers: today minus its look-back. */
export function liveWindowStart(today: string, lookbackDays: number): string {
  return addDays(today, -lookbackDays);
}

// ---------------------------------------------------------------------------
// Portal adoption: new accounts chart and "All time"
// ---------------------------------------------------------------------------

/** admin-analytics accepts at most this many days in a period (MAX_RANGE_DAYS). */
const MAX_PERIOD_DAYS = 3 * 366;

/** The earliest day a period can start: admin-analytics takes at most MAX_PERIOD_DAYS. */
export const earliestPeriodDay = (today: string): string => addDays(today, -(MAX_PERIOD_DAYS - 1));

/** The earliest day Portal adoption's picker offers: the first hub account
 *  (so "All time" starts there), but never further back than the function
 *  accepts. Until the first account's day is known it's the live window. */
export function adoptionPickerMin(firstAccountDay: string | null | undefined, today: string, windowStart: string): string {
  if (!firstAccountDay) return windowStart;
  const earliest = earliestPeriodDay(today);
  const start = firstAccountDay > earliest ? firstAccountDay : earliest;
  return start < windowStart ? start : windowStart;
}

export interface JoinsBar {
  /** First day of the bar. */
  day: string;
  label: string;
  /** Tooltip title: the day, or the week's first and last day. */
  title: string;
  count: number;
}

/** Longest period shown one bar per day; longer ones are grouped by week. */
export const JOINS_DAILY_LIMIT = 92;

/** The chart's bars for a period: every day (or week) in it, including the
 *  ones with no new accounts, oldest first. */
export function joinsBars(joins: AdoptionJoins, range: DayRange): { groupBy: "day" | "week"; bars: JoinsBar[] } {
  const counts = new Map(joins.days.map((d) => [d.day, d.count]));
  const groupBy = rangeLength(range) > JOINS_DAILY_LIMIT ? "week" : "day";
  const step = groupBy === "week" ? 7 : 1;
  const bars: JoinsBar[] = [];
  for (let day = range.from; day <= range.to; day = addDays(day, step)) {
    const lastDay = addDays(day, step - 1) > range.to ? range.to : addDays(day, step - 1);
    let count = 0;
    for (let d = day; d <= lastDay; d = addDays(d, 1)) count += counts.get(d) ?? 0;
    bars.push({
      day,
      label: formatDay(day, false),
      title: day === lastDay ? formatDay(day) : `${formatDay(day, false)} – ${formatDay(lastDay)}`,
      count,
    });
  }
  return { groupBy, bars };
}
