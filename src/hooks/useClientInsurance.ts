import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useIsAdmin } from "@/hooks/useAdmin";
import {
  type AdminInsuranceRow,
  type InsuranceAnswer,
  type InsuranceSource,
  type InsurerId,
  answerFromRow,
  parseAdminInsuranceRows,
  promptSnoozedUntil,
  rowFromAnswer,
} from "@/lib/insurance";

export const clientInsuranceKey = (userId: string | undefined) => ["client-insurance", userId ?? null] as const;
export const ADMIN_CLIENT_INSURANCE_KEY = ["admin-client-insurance"] as const;
export const insurancePromptSnoozeKey = (userId: string | undefined) => ["insurance-prompt-snooze", userId ?? null] as const;

// profiles.insurance_prompt_snoozed_until is newer than the generated types.
interface SnoozeQuery extends PromiseLike<{ data: { insurance_prompt_snoozed_until?: string | null } | null; error: unknown }> {
  select(columns: string): SnoozeQuery;
  update(values: { insurance_prompt_snoozed_until: string }): SnoozeQuery;
  eq(column: string, value: string): SnoozeQuery;
  maybeSingle(): SnoozeQuery;
}
const profiles = () => (supabase as unknown as { from(table: "profiles"): SnoozeQuery }).from("profiles");

/** The signed-in member's insurance answer: null if they haven't told us yet. */
export function useClientInsurance() {
  const { user } = useAuth();
  return useQuery<InsuranceAnswer | null>({
    queryKey: clientInsuranceKey(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("client_insurance")
        .select("user_id, insurer, insurer_other, plan_name, plan_listed, main_policy_holder, renewal_month, source, updated_at")
        .eq("user_id", user!.id)
        .maybeSingle();
      if (error) throw error;
      return answerFromRow(data);
    },
    enabled: !!user?.id,
    staleTime: 5 * 60_000,
  });
}

/** Saves (or replaces) the member's answer. */
export function useSaveClientInsurance() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ answer, source }: { answer: InsuranceAnswer; source: InsuranceSource }) => {
      if (!user?.id) throw new Error("Please sign in again.");
      const row = rowFromAnswer(answer, user.id, source);
      const { data, error } = await supabase
        .from("client_insurance")
        .upsert(row, { onConflict: "user_id" })
        .select("user_id, insurer, insurer_other, plan_name, plan_listed, main_policy_holder, renewal_month, source, updated_at")
        .single();
      if (error) throw error;
      return answerFromRow(data) ?? answerFromRow(row);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(clientInsuranceKey(user?.id), saved);
      queryClient.invalidateQueries({ queryKey: ADMIN_CLIENT_INSURANCE_KEY });
    },
  });
}

/**
 * When the member last put off the dashboard question ("Not now"), kept on
 * their profile so it holds on every device. null if never, or if the profile
 * can't be read (the browser's own snooze still applies then).
 */
export function useInsurancePromptSnooze() {
  const { user } = useAuth();
  return useQuery<string | null>({
    queryKey: insurancePromptSnoozeKey(user?.id),
    queryFn: async () => {
      const { data, error } = await profiles().select("insurance_prompt_snoozed_until").eq("user_id", user!.id).maybeSingle();
      if (error) return null;
      return data?.insurance_prompt_snoozed_until ?? null;
    },
    enabled: !!user?.id,
    staleTime: 5 * 60_000,
  });
}

/** "Not now": put the dashboard question off for 30 days on the member's profile. */
export function useSnoozeInsurancePrompt() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!user?.id) throw new Error("Please sign in again.");
      const until = promptSnoozedUntil();
      const { error } = await profiles().update({ insurance_prompt_snoozed_until: until }).eq("user_id", user.id);
      if (error) throw error;
      return until;
    },
    onSuccess: (until) => queryClient.setQueryData(insurancePromptSnoozeKey(user?.id), until),
  });
}

/**
 * The optional one-tap question after a booking: which insurer, if any.
 * Asked only until the member has told us (anywhere); once answered here it
 * stays visible to say thanks. The plan goes in their profile.
 */
export function useAfterBookingInsurance() {
  const { data: answer, isPending, error } = useClientInsurance();
  const save = useSaveClientInsurance();
  const [saved, setSaved] = useState<InsurerId | null>(null);
  const [failed, setFailed] = useState(false);

  const choose = (insurer: InsurerId) => {
    setFailed(false);
    save.mutate(
      {
        answer: { insurer, insurerOther: null, planName: null, planListed: false, mainPolicyHolder: null, renewalMonth: null },
        source: "booking",
      },
      { onSuccess: () => setSaved(insurer), onError: () => setFailed(true) }
    );
  };

  return {
    visible: !(isPending || error || (answer && !saved)),
    saved,
    failed,
    saving: save.isPending,
    choose,
  };
}

/** Removes the member's answer altogether. */
export function useRemoveClientInsurance() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!user?.id) throw new Error("Please sign in again.");
      const { error } = await supabase.from("client_insurance").delete().eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.setQueryData(clientInsuranceKey(user?.id), null);
      queryClient.invalidateQueries({ queryKey: ADMIN_CLIENT_INSURANCE_KEY });
    },
  });
}

/** Admin > Insurance: every member's answer with their latest therapist. */
export function useAdminClientInsurance() {
  const { data: isAdmin } = useIsAdmin();
  return useQuery<AdminInsuranceRow[]>({
    queryKey: ADMIN_CLIENT_INSURANCE_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_client_insurance");
      if (error) throw error;
      return parseAdminInsuranceRows(data);
    },
    enabled: isAdmin === true,
    staleTime: 5 * 60_000,
  });
}
