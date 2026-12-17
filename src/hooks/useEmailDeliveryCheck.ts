import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { type DeliveryCheckRun, parseDeliveryCheck } from "@/lib/emailDeliveryCheck";

// Admin > Email > Delivery check: the saved runs (admin-only table) and
// "Run check now" (the email-delivery-check function).

const KEY = ["email-delivery-checks"];
const HISTORY = 30;
const RUN_TIMEOUT_MS = 120_000;

export function useEmailDeliveryChecks() {
  return useQuery<DeliveryCheckRun[], Error>({
    queryKey: KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("email_delivery_checks")
        .select("*")
        .order("ran_at", { ascending: false })
        .limit(HISTORY);
      if (error) throw new Error(error.message);
      return (data ?? [])
        .map((row) => parseDeliveryCheck(row as Record<string, unknown>))
        .filter((run): run is DeliveryCheckRun => run !== null);
    },
    staleTime: 1000 * 60,
    retry: false,
  });
}

/** Runs the check now. Takes up to about a minute: it waits for a test email. */
export function useRunDeliveryCheck() {
  const queryClient = useQueryClient();
  return useMutation<DeliveryCheckRun | null, Error>({
    mutationFn: async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), RUN_TIMEOUT_MS);
      try {
        const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/email-delivery-check`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "run" }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`);
        }
        return data?.check ? parseDeliveryCheck(data.check) : null;
      } catch (error) {
        if (controller.signal.aborted) throw new Error("The check is taking too long. Please try again.");
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
