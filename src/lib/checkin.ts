// Labels for the day-7 check-in (supabase/functions/checkin-emails): the
// reasons a client can give on the /check-in page, and how the admin Not
// booked back page describes each client's check-in.

import type { CheckinChoice, StopReason } from "../../supabase/functions/checkin-emails/logic.ts";

/** What the client sees on /check-in when they're stopping for now. */
export const STOP_REASON_LABELS: Record<StopReason, string> = {
  finished: "I've finished for now",
  timing: "The timing doesn't suit right now",
  cost: "The cost",
  not_right_fit: "It wasn't the right fit",
  other: "Something else",
};

/** The same reasons, short, for staff. */
export const STOP_REASON_SHORT: Record<StopReason, string> = {
  finished: "finished for now",
  timing: "timing",
  cost: "cost",
  not_right_fit: "not the right fit",
  other: "other reason",
};

export const CHOICE_LABELS: Record<CheckinChoice, string> = {
  book: "Opened booking with their therapist",
  times: "Looked at other times",
  stop: "Stopping for now",
};
