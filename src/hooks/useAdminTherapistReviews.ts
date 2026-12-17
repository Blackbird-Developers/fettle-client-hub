import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsAdmin } from "@/hooks/useAdmin";
import { supabase } from "@/integrations/supabase/client";
import { isMissingFunctionError } from "@/lib/customerFollowups";
import type { FeedbackStatus } from "@/lib/hubFeedback";
import type { AdminTherapistReview, TherapistReviewClient } from "@/lib/therapistReviews";

const QUERY_KEY = ["admin", "therapist-reviews"];

/** Every therapist review, newest first, without who wrote it. */
export function useAdminTherapistReviews() {
  const { data: isAdmin } = useIsAdmin();

  return useQuery<AdminTherapistReview[], { code?: string; message: string }>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const rows: AdminTherapistReview[] = [];
      // Paged past the API's 1000-row cap.
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.rpc("admin_therapist_reviews").range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      return rows;
    },
    enabled: isAdmin === true,
    staleTime: 1000 * 60,
    // Missing function = migration not applied yet; retrying won't help.
    retry: (failureCount, error) => !isMissingFunctionError(error) && failureCount < 2,
  });
}

/** Reviews nobody has read yet (0 until loaded). */
export function useNewTherapistReviewCount(): number {
  const { data } = useAdminTherapistReviews();
  return data ? data.filter((row) => row.status === "new").length : 0;
}

/**
 * Who wrote one review. A mutation, not a query: each look is recorded in the
 * activity log, so it must only run on a click and never be refetched or cached.
 */
export function useReviewClient() {
  return useMutation({
    mutationFn: async (reviewId: string): Promise<TherapistReviewClient | null> => {
      const { data, error } = await supabase.rpc("admin_therapist_review_client", { p_review_id: reviewId });
      if (error) throw error;
      return data[0] ?? null;
    },
    gcTime: 0,
  });
}

// Marks a review new / read / actioned. Updates the cached list straight away
// and rolls back if the save fails.
export function useUpdateReviewStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: FeedbackStatus }) => {
      const { error } = await supabase.rpc("set_therapist_review_status", { p_review_id: id, p_status: status });
      if (error) throw error;
    },
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<AdminTherapistReview[]>(QUERY_KEY);
      queryClient.setQueryData<AdminTherapistReview[]>(QUERY_KEY, (rows) =>
        rows?.map((row) => (row.id === id ? { ...row, status } : row))
      );
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(QUERY_KEY, context.previous);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });
}
