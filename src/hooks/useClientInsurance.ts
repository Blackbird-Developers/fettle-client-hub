import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useIsAdmin } from "@/hooks/useAdmin";
import {
  type AdminInsuranceRow,
  type InsuranceAnswer,
  type InsuranceSource,
  answerFromRow,
  parseAdminInsuranceRows,
  rowFromAnswer,
} from "@/lib/insurance";

export const clientInsuranceKey = (userId: string | undefined) => ["client-insurance", userId ?? null] as const;
export const ADMIN_CLIENT_INSURANCE_KEY = ["admin-client-insurance"] as const;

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
