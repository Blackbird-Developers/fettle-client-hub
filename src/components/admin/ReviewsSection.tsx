import { TherapistReviews } from "./TherapistReviews";
import { TrustpilotTexts } from "./TrustpilotTexts";

/** Admin > Reviews: clients' reviews of their therapists, then the Trustpilot texts. */
export function ReviewsSection() {
  return (
    <div className="space-y-6">
      <TherapistReviews />
      <TrustpilotTexts />
    </div>
  );
}
