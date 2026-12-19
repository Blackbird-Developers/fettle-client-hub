// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReviewSmsData } from "@/hooks/useReviewSms";
import type { ReviewSmsRow } from "../../../supabase/functions/review-sms/logic.ts";
import { textOutcome } from "@/lib/reviewSms";
import { TrustpilotTextsBody } from "./TrustpilotTexts";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const NOW = Date.parse("2026-12-19T12:00:00Z");

const row = (extra: Partial<ReviewSmsRow> = {}): ReviewSmsRow => ({
  createdAt: "2026-12-18T11:00:00Z",
  sentAt: "2026-12-18T11:00:04Z",
  status: "sent",
  delivery: "delivered",
  optedOut: false,
  service: "individual",
  error: null,
  ...extra,
});

const data = (extra: Partial<ReviewSmsData> = {}): ReviewSmsData => ({
  settings: {
    live: false,
    audience: "consented",
    sendmodeKeySet: false,
    trustpilotUrlSet: false,
    deliveryReportsSet: false,
    senderId: "Fettle",
  },
  credits: null,
  notSetUp: false,
  rows: [],
  optOutsTotal: 0,
  ...extra,
});

describe("TrustpilotTextsBody", () => {
  it("shows a dry run, who it goes to and what's still to set up", () => {
    render(<TrustpilotTextsBody data={data()} now={NOW} />);
    expect(screen.getByText("Dry run: nothing is sent")).toBeInTheDocument();
    expect(screen.getByText("clients who agreed to marketing on My Fettle")).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(within(list).getByText("Sendmode access key")).toBeInTheDocument();
    expect(within(list).getAllByText(": not set yet")).toHaveLength(3);
    expect(screen.getByText(/No texts yet/)).toBeInTheDocument();
  });

  it("shows live texts, totals and the latest texts", () => {
    render(
      <TrustpilotTextsBody
        now={NOW}
        data={data({
          settings: {
            live: true,
            audience: "everyone",
            sendmodeKeySet: true,
            trustpilotUrlSet: true,
            deliveryReportsSet: true,
            senderId: "Fettle",
          },
          credits: 1250.5,
          optOutsTotal: 3,
          rows: [
            row(),
            row({ delivery: "undelivered", optedOut: true, service: "couples" }),
            row({ status: "failed", delivery: null, error: "sendmode_11" }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("every client who gets that far, with an opt-out link")).toBeInTheDocument();
    expect(screen.queryByText("Still to set up before it can go live")).not.toBeInTheDocument();
    expect(screen.getByText("1,250.5")).toBeInTheDocument();
    expect(screen.getByText("3 numbers in all")).toBeInTheDocument();
    expect(screen.getByText("1 couldn't be sent")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("Couldn't send (sendmode_11)")).toBeInTheDocument();
    expect(within(table).getByText("· opted out", { exact: false })).toBeInTheDocument();
  });

  it("says when the database update isn't applied", () => {
    render(<TrustpilotTextsBody data={data({ notSetUp: true })} now={NOW} />);
    expect(screen.getByText("Not set up yet")).toBeInTheDocument();
  });
});

describe("textOutcome", () => {
  it("puts each status into words", () => {
    expect(textOutcome(row())).toBe("Delivered");
    expect(textOutcome(row({ delivery: null }))).toBe("Sent, waiting for a delivery report");
    expect(textOutcome(row({ delivery: "dispatched" }))).toBe("Sent, waiting for a delivery report");
    expect(textOutcome(row({ delivery: "blocked" }))).toBe("Blocked: number opted out with Sendmode");
    expect(textOutcome(row({ status: "failed", error: null }))).toBe("Couldn't send");
    expect(textOutcome(row({ status: "claimed" }))).toBe("Sending");
  });
});
