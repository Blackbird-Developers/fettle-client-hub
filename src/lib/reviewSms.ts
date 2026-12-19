import type { ReviewSmsRow } from "../../supabase/functions/review-sms/logic.ts";

/** What happened to one text, in words. */
export function textOutcome(row: Pick<ReviewSmsRow, "status" | "delivery" | "error">): string {
  if (row.status === "failed") return row.error ? `Couldn't send (${row.error})` : "Couldn't send";
  if (row.status === "claimed") return "Sending";
  switch (row.delivery) {
    case "delivered":
      return "Delivered";
    case "expired":
      return "Not delivered (phone off too long)";
    case "undelivered":
      return "Not delivered";
    case "rejected":
      return "Rejected by the network";
    case "blocked":
      return "Blocked: number opted out with Sendmode";
    default:
      return "Sent, waiting for a delivery report";
  }
}
