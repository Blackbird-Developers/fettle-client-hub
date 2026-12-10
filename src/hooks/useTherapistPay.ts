import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useIsAdmin } from "@/hooks/useAdmin";
import { type TherapistPayRow, parseTherapistPayRows } from "@/lib/therapistPay";

export const THERAPIST_PAY_QUERY_KEY = ["admin-therapist-pay"] as const;

/** Every therapist in the Acuity copy, with their pay per session. */
export function useTherapistPay() {
  const { data: isAdmin } = useIsAdmin();
  return useQuery<TherapistPayRow[]>({
    queryKey: THERAPIST_PAY_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_therapist_pay");
      if (error) throw error;
      return parseTherapistPayRows(data);
    },
    enabled: isAdmin === true,
    staleTime: 1000 * 60 * 5,
  });
}

/** Saves one therapist's pay. The First 30 days board picks it up on its next load. */
export function useSetTherapistPay() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ calendarId, pay }: { calendarId: number; pay: number }) => {
      const { error } = await supabase
        .from("therapist_pay")
        .upsert({ calendar_id: calendarId, pay_per_session: pay }, { onConflict: "calendar_id" });
      if (error) throw error;
    },
    onSuccess: (_data, { calendarId, pay }) => {
      queryClient.setQueryData<TherapistPayRow[]>(THERAPIST_PAY_QUERY_KEY, (rows) =>
        rows?.map((row) => (row.calendarId === calendarId ? { ...row, pay } : row))
      );
      queryClient.invalidateQueries({ queryKey: ["admin-analytics-value"] });
    },
  });
}
