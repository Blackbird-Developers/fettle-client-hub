import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Audience, ReviewSmsRow } from "../../supabase/functions/review-sms/logic.ts";

export interface ReviewSmsSettings {
  live: boolean;
  audience: Audience;
  sendmodeKeySet: boolean;
  trustpilotUrlSet: boolean;
  deliveryReportsSet: boolean;
  senderId: string;
}

export interface ReviewSmsData {
  settings: ReviewSmsSettings;
  /** Sendmode credit balance; null when it isn't set up or didn't answer. */
  credits: number | null;
  /** The database update isn't applied yet. */
  notSetUp: boolean;
  /** Newest first. */
  rows: ReviewSmsRow[];
  optOutsTotal: number;
}

const TIMEOUT_MS = 30_000;

/** Admin > Reviews: the Trustpilot texts (admin-review-sms). */
export function useReviewSms() {
  return useQuery<ReviewSmsData, Error>({
    queryKey: ["admin", "review-sms"],
    queryFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-review-sms`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.settings) {
        throw new Error(data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`);
      }
      return data as ReviewSmsData;
    },
    staleTime: 1000 * 60,
    retry: false,
  });
}
