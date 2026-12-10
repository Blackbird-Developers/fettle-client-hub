// Front-end helpers for the Churn section's Lifetime value page: the
// admin-analytics query, its settings in the URL, and labels. The numbers
// come from supabase/functions/admin-analytics/ltv.ts.

import {
  type LtvParams,
  type LtvReport,
  DEFAULT_LTV_COHORT_COUNT,
  LTV_COHORT_COUNTS,
} from "../../supabase/functions/admin-analytics/ltv.ts";

export type LtvResponse = LtvReport & {
  generatedAt: string;
  data: {
    lastRefreshedAt: string;
    historyComplete: boolean;
    historyFrom: string | null;
    paymentsRefreshedAt: string | null;
    /** Payments before this date aren't copied yet; null = all are. */
    paymentsFrom: string | null;
    paymentsReady: boolean;
  };
  params: LtvParams;
};

/** An admin-analytics deployed before this page answers action=ltv with the other boards' numbers. */
export function isLtvResponse(value: unknown): value is LtvResponse {
  const v = value as Partial<LtvResponse> | null;
  return !!v && Array.isArray(v.cohorts) && Array.isArray(v.curve) && !!v.average;
}

export function readLtvSettings(search: URLSearchParams): LtvParams {
  const count = Number(search.get("count"));
  return { count: (LTV_COHORT_COUNTS as readonly number[]).includes(count) ? count : DEFAULT_LTV_COHORT_COUNT };
}

export function ltvQuery(settings: LtvParams): string {
  const search = new URLSearchParams({ action: "ltv" });
  if (settings.count !== DEFAULT_LTV_COHORT_COUNT) search.set("count", String(settings.count));
  return search.toString();
}

/** "1", "2–3", "12+" sessions. */
export function bucketLabel(bucket: { from: number; to: number | null }): string {
  if (bucket.to === null) return `${bucket.from}+`;
  return bucket.from === bucket.to ? String(bucket.from) : `${bucket.from}–${bucket.to}`;
}

/** "3.4" sessions, "–" when unknown. */
export function formatSessions(n: number | null): string {
  return n === null ? "–" : n.toFixed(1);
}

/** "2.1×". */
export function formatTimes(n: number | null): string {
  return n === null ? "–" : `${n.toFixed(1)}×`;
}
