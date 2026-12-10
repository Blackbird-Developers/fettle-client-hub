// Front-end helpers for the Therapists admin page: the admin-analytics
// query, its settings in the URL, and labels. The numbers come from
// supabase/functions/admin-analytics/therapistStats.ts.

import type { DateRange } from "../../supabase/functions/admin-analytics/logic.ts";
import type { TherapistStatsReport } from "../../supabase/functions/admin-analytics/therapistStats.ts";

export type TherapistStatsResponse = TherapistStatsReport & {
  generatedAt: string;
  data: { lastRefreshedAt: string; historyComplete: boolean; historyFrom: string | null };
};

/** An admin-analytics deployed before this page answers action=therapists with the other boards' numbers. */
export function isTherapistStatsResponse(value: unknown): value is TherapistStatsResponse {
  const v = value as Partial<TherapistStatsResponse> | null;
  return !!v && Array.isArray(v.therapists) && !!v.fettle && Array.isArray(v.series);
}

/** Periods offered: whole calendar months up to today. */
export const THERAPIST_PERIODS = [3, 6, 12, 24] as const;
export type TherapistPeriod = (typeof THERAPIST_PERIODS)[number];
export const DEFAULT_THERAPIST_PERIOD: TherapistPeriod = 12;

export interface TherapistStatsSettings {
  months: TherapistPeriod;
  calendarId: number | null;
}

export function readTherapistStatsSettings(search: URLSearchParams): TherapistStatsSettings {
  const months = Number(search.get("months"));
  const therapist = search.get("therapist") ?? "";
  return {
    months: (THERAPIST_PERIODS as readonly number[]).includes(months) ? (months as TherapistPeriod) : DEFAULT_THERAPIST_PERIOD,
    calendarId: /^\d+$/.test(therapist) ? Number(therapist) : null,
  };
}

export function therapistStatsToSearch(settings: TherapistStatsSettings): URLSearchParams {
  const search = new URLSearchParams();
  if (settings.months !== DEFAULT_THERAPIST_PERIOD) search.set("months", String(settings.months));
  if (settings.calendarId !== null) search.set("therapist", String(settings.calendarId));
  return search;
}

/** The last `months` calendar months, this one included, ending today. */
export function periodRange(months: number, today: string): DateRange {
  const [y, m] = today.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - months, 1)).toISOString().slice(0, 10);
  return { from, to: today };
}

export function therapistStatsQuery(settings: TherapistStatsSettings, today: string): string {
  const range = periodRange(settings.months, today);
  const search = new URLSearchParams({ action: "therapists", from: range.from, to: range.to });
  if (settings.calendarId !== null) search.set("calendar", String(settings.calendarId));
  return search.toString();
}

/** "+6 pts" against the Fettle average; null when either is missing. */
export function pointsAgainst(rate: number | null, average: number | null): string | null {
  if (rate === null || average === null) return null;
  const diff = Math.round((rate - average) * 100);
  return diff === 0 ? "Same as Fettle" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} pts against Fettle`;
}
