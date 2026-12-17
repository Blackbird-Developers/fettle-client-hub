import type { Database } from "@/integrations/supabase/types";
import type { FeedbackStatus } from "@/lib/hubFeedback";

// Clients' reviews of their therapists, as the admin Reviews page sees them:
// no client, account or booking in the list. Who wrote one is a separate,
// logged request (see the admin_therapist_reviews migration).

type Functions = Database["public"]["Functions"];

export type AdminTherapistReview = Functions["admin_therapist_reviews"]["Returns"][number];
export type TherapistReviewClient = Functions["admin_therapist_review_client"]["Returns"][number];

/** Reviews with this many stars or fewer are worth a look. */
export const LOW_RATING_MAX = 3;

export interface ReviewFilters {
  status: FeedbackStatus | "all";
  /** Therapist name, or "all". */
  therapist: string;
  rating: "all" | "low";
}

export const DEFAULT_REVIEW_FILTERS: ReviewFilters = { status: "all", therapist: "all", rating: "all" };

/** Reviews matching the filters, newest first. */
export function filterReviews(rows: AdminTherapistReview[], filters: ReviewFilters): AdminTherapistReview[] {
  return rows
    .filter(
      (row) =>
        (filters.status === "all" || row.status === filters.status) &&
        (filters.therapist === "all" || row.therapist_name === filters.therapist) &&
        (filters.rating === "all" || row.rating <= LOW_RATING_MAX)
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Every therapist with a review, A to Z. */
export function reviewedTherapists(rows: AdminTherapistReview[]): string[] {
  return [...new Set(rows.map((row) => row.therapist_name))].sort((a, b) => a.localeCompare(b));
}

export interface ReviewSummary {
  total: number;
  new: number;
  /** To one decimal place; null with no reviews. */
  averageRating: number | null;
  shareable: number;
}

export function summariseReviews(rows: AdminTherapistReview[]): ReviewSummary {
  return {
    total: rows.length,
    new: rows.filter((row) => row.status === "new").length,
    averageRating:
      rows.length === 0 ? null : Math.round((rows.reduce((sum, row) => sum + row.rating, 0) / rows.length) * 10) / 10,
    shareable: rows.filter((row) => row.public_consent).length,
  };
}
