// Front-end helpers for the admin Churn section's Cohorts page: the
// admin-analytics query, its settings in the URL, and labels. The numbers
// come from supabase/functions/admin-analytics/cohorts.ts.

import {
  type Behaviour,
  type CohortParams,
  type CohortReport,
  COHORT_COUNTS,
  DEFAULT_COHORT_COUNT,
} from "../../supabase/functions/admin-analytics/cohorts.ts";
import { CHURN_SERVICES, type ChurnService } from "../../supabase/functions/admin-analytics/churn.ts";

export type CohortsResponse = CohortReport & {
  generatedAt: string;
  data: { lastRefreshedAt: string; historyComplete: boolean; historyFrom: string | null };
  params: CohortParams;
};

/** An admin-analytics deployed before this page answers action=cohorts with the other boards' numbers. */
export function isCohortsResponse(value: unknown): value is CohortsResponse {
  const v = value as Partial<CohortsResponse> | null;
  return !!v && Array.isArray(v.rows) && Array.isArray(v.average) && Array.isArray(v.behaviours);
}

/** The page's settings, kept in the URL so a view can be shared. */
export function readCohortSettings(search: URLSearchParams): CohortParams {
  const count = Number(search.get("count"));
  const service = search.get("service");
  const calendar = search.get("calendar") ?? "";
  return {
    count: (COHORT_COUNTS as readonly number[]).includes(count) ? count : DEFAULT_COHORT_COUNT,
    filters: {
      service: (CHURN_SERVICES as readonly string[]).includes(service ?? "") ? (service as ChurnService) : null,
      calendarId: /^\d+$/.test(calendar) ? Number(calendar) : null,
    },
  };
}

export function cohortSettingsToSearch(settings: CohortParams): URLSearchParams {
  const search = new URLSearchParams();
  if (settings.count !== DEFAULT_COHORT_COUNT) search.set("count", String(settings.count));
  if (settings.filters.service) search.set("service", settings.filters.service);
  if (settings.filters.calendarId !== null) search.set("calendar", String(settings.filters.calendarId));
  return search;
}

export function cohortsQuery(settings: CohortParams): string {
  return new URLSearchParams({ action: "cohorts", ...Object.fromEntries(cohortSettingsToSearch(settings)) }).toString();
}

export const BEHAVIOUR_LABELS: Record<Behaviour, { did: string; didNot: string; title: string; note: string }> = {
  second_soon: {
    title: "Second session within 14 days",
    did: "Had session 2 within 14 days",
    didNot: "Didn't",
    note: "Clients who started less than 14 days ago are left out until it's known. This one partly defines early months: someone who had session 2 soon is likely to show in month 0 or 1.",
  },
  self_booked: {
    title: "Booked their first session online",
    did: "Booked it themselves (website, hub or Acuity page)",
    didNot: "Booked by the team",
    note: "From who made the first booking in Acuity. Bookings not checked yet are left out.",
  },
  hub_account: {
    title: "Has a My Fettle account",
    did: "Has an account",
    didNot: "No account",
    note: "Whether they have an account today, not when they started, so clients who stayed longer have had more chances to sign up.",
  },
  bundle: {
    title: "Used a bundle early on",
    did: "Booked a session with a bundle within 30 days",
    didNot: "Didn't",
    note: "Paying for several sessions up front goes with coming back for them, so expect a gap here.",
  },
  free_call: {
    title: "Had a free call first",
    did: "Had a free call (Let's Talk, Talk with Alex or Introduction Chat) before session 1",
    didNot: "Didn't",
    note: "Free calls are matched by email, so a call booked with another email doesn't count.",
  },
};

/** "Oct 2026". */
export function formatCohortMonth(start: string): string {
  const [y, m] = start.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IE", { month: "short", year: "numeric", timeZone: "UTC" });
}
