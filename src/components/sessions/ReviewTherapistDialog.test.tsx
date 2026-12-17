// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReviewTherapistDialog } from "./ReviewTherapistDialog";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const PRIVATE =
  "Your therapist won't see this review. Only the Fettle team can read it.";
const PUBLIC =
  "Your therapist won't be sent this review, but they may see it if Fettle shares it publicly.";

function open(publicConsent?: boolean) {
  render(
    <ReviewTherapistDialog
      open
      onOpenChange={() => {}}
      appointmentId={1}
      therapistName="Sam Example"
      existingReview={
        publicConsent === undefined
          ? undefined
          : {
              id: "r1",
              appointment_id: "1",
              calendar_id: 7,
              therapist_name: "Sam Example",
              rating: 5,
              comment: null,
              public_consent: publicConsent,
              created_at: "2026-12-01T10:00:00.000Z",
              updated_at: null,
            }
      }
    />,
  );
}

describe("ReviewTherapistDialog", () => {
  it("tells the client their therapist won't see the review", () => {
    open();
    expect(screen.getByText(PRIVATE)).toBeInTheDocument();
    expect(screen.queryByText(PUBLIC)).toBeNull();
  });

  it("says a public share is the one way the therapist could see it", () => {
    open();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByText(PUBLIC)).toBeInTheDocument();
    expect(screen.queryByText(PRIVATE)).toBeNull();
  });

  it("shows the right line when editing a review that was already shared", () => {
    open(true);
    expect(screen.getByText(PUBLIC)).toBeInTheDocument();
  });
});
