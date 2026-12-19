import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { type HubEmailStatsRow, type StatsPeriod, periodRange } from "@/lib/hubEmailStats";
import type { HubEmailImpactRow } from "@/lib/hubEmailImpact";
import { type FirstSessionBookings, parseFirstSessionBookings } from "@/lib/firstSessionBookings";
import { type EmailSwitches, parseEmailSwitches } from "../../supabase/functions/admin-hub-emails/switches.ts";

// Figures for Admin > Email > Hub emails (admin-only RPCs; counts only).

type DbError = { code?: string; message: string };

const STATS_KEY = ["hub-email-stats"];
const COVERAGE_KEY = ["hub-email-coverage"];
const IMPACT_KEY = ["hub-email-impact"];
const SWITCHES_KEY = ["hub-email-switches"];
const SWITCHES_TIMEOUT_MS = 20_000;
const FIRST_SESSION_KEY = ["hub-email-first-session"];
const FIRST_SESSION_TIMEOUT_MS = 45_000;

/** Per email type, for the chosen period. */
export function useHubEmailStats(period: StatsPeriod) {
  const { from, to } = periodRange(period);
  return useQuery<HubEmailStatsRow[], DbError>({
    queryKey: [...STATS_KEY, from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_hub_email_stats", { p_from: from, p_to: to });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** What people did after each email, for the chosen period (admin_hub_email_impact). */
export function useHubEmailImpact(period: StatsPeriod) {
  const { from, to } = periodRange(period);
  return useQuery<HubEmailImpactRow[], DbError>({
    queryKey: [...IMPACT_KEY, from, to],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_hub_email_impact", { p_from: from, p_to: to });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/**
 * Which emails' on/off settings are on in Supabase (admin-hub-emails, true or
 * false only), so the page shows each email's real state.
 */
export function useHubEmailSwitches() {
  return useQuery<EmailSwitches, Error>({
    queryKey: SWITCHES_KEY,
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-hub-emails`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "switches" }),
        signal: AbortSignal.timeout(SWITCHES_TIMEOUT_MS),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`);
      }
      const switches = parseEmailSwitches(data?.switches);
      if (!switches) throw new Error("The settings came back in an unexpected form.");
      return switches;
    },
    staleTime: 1000 * 60,
    retry: false,
  });
}

/**
 * Bookings after the first-session email, for emails sent in the chosen
 * period (admin-hub-emails, counts only). Only fetched while that email is
 * on screen, as it reads the whole session copy.
 */
export function useFirstSessionBookings(period: StatsPeriod, enabled: boolean) {
  const { from, to } = periodRange(period);
  return useQuery<FirstSessionBookings, Error>({
    queryKey: [...FIRST_SESSION_KEY, from, to],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-hub-emails`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "first_session", from, to }),
        signal: AbortSignal.timeout(FIRST_SESSION_TIMEOUT_MS),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`);
      }
      const bookings = parseFirstSessionBookings(data?.bookings);
      if (!bookings) throw new Error("The figures came back in an unexpected form.");
      return bookings;
    },
    enabled,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export interface HubEmailCoverage {
  /** The first hub email with figures, live or from Resend's history. */
  hubSince: string | null;
  /** The first hub email recorded as it was sent. */
  liveSince: string | null;
  /** Hub emails brought in from Resend's history. */
  imported: number;
  /** The first portal invite (tracked since October). */
  portalSince: string | null;
}

export function useHubEmailCoverage() {
  return useQuery<HubEmailCoverage, DbError>({
    queryKey: COVERAGE_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_hub_email_coverage");
      if (error) throw error;
      const row = data?.[0];
      return {
        hubSince: row?.hub_since ?? null,
        liveSince: row?.live_since ?? null,
        imported: Number(row?.imported ?? 0) || 0,
        portalSince: row?.portal_since ?? null,
      };
    },
    staleTime: 1000 * 60 * 5,
    retry: false,
  });
}

export interface HubEmailImportResult {
  /** Emails Resend listed in the last 30 days. */
  listed: number;
  /** Newly recorded. */
  recorded: number;
  /** Already recorded before. */
  alreadyRecorded: number;
  /** From the hub's address, but not one of the emails on this page. */
  unrecognised: number;
  /** Sent from another address on the same Resend account. */
  otherSenders: number;
  /** Portal invites, which were already counted. */
  trackedElsewhere: number;
}

const IMPORT_TIMEOUT_MS = 150_000;
/** Each call works for up to 90 seconds; a few calls cover any 30 days. */
const MAX_IMPORT_CALLS = 6;

async function importOnce(after: string | null): Promise<HubEmailImportResult & { next: string | null }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error("Please sign in again.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMPORT_TIMEOUT_MS);
  try {
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-hub-emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "import", ...(after ? { after } : {}) }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`);
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("This is taking too long. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Brings Resend's last 30 days into the figures. Safe to run again. */
export function useImportHubEmails() {
  const queryClient = useQueryClient();
  return useMutation<HubEmailImportResult, Error>({
    mutationFn: async () => {
      const total: HubEmailImportResult = {
        listed: 0,
        recorded: 0,
        alreadyRecorded: 0,
        unrecognised: 0,
        otherSenders: 0,
        trackedElsewhere: 0,
      };
      let after: string | null = null;
      for (let call = 0; call < MAX_IMPORT_CALLS; call++) {
        const part = await importOnce(after);
        for (const key of Object.keys(total) as (keyof HubEmailImportResult)[]) {
          total[key] += Number(part[key] ?? 0) || 0;
        }
        if (!part.next) break;
        after = part.next;
      }
      return total;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STATS_KEY });
      queryClient.invalidateQueries({ queryKey: COVERAGE_KEY });
      queryClient.invalidateQueries({ queryKey: IMPACT_KEY });
    },
  });
}
