// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type KlaviyoPerformanceResponse,
  buildCampaignRows,
  buildFlowRows,
  sumStats,
} from "../../../supabase/functions/admin-klaviyo/logic.ts";
import { KlaviyoPerformance } from "./KlaviyoPerformance";

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  error: null as unknown,
  timeframes: [] as string[],
}));

vi.mock("@/hooks/useAdmin", () => ({
  useKlaviyoPerformance: (timeframe: string) => {
    state.timeframes.push(timeframe);
    return { data: state.data, error: state.error, isLoading: false, isFetching: false, refetch: vi.fn() };
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const flowReport = [
  {
    groupings: { flow_id: "F2", flow_name: "Welcome", flow_message_id: "M1", flow_message_name: "Welcome email 1" },
    statistics: { recipients: 200, delivered: 200, opens_unique: 100, clicks_unique: 20, unsubscribes: 2, conversion_uniques: 10 },
  },
  {
    groupings: { flow_id: "F2", flow_name: "Welcome", flow_message_id: "M2", flow_message_name: "Welcome email 2" },
    statistics: { recipients: 100, delivered: 100, opens_unique: 20, clicks_unique: 1, unsubscribes: 1, conversion_uniques: 2 },
  },
];
const campaignReport = [
  { groupings: { campaign_id: "C1", campaign_message_id: "A" }, statistics: { recipients: 1000, delivered: 950, opens_unique: 380 } },
];

const response = (): KlaviyoPerformanceResponse => ({
  generatedAt: "2026-12-09T10:00:00Z",
  timeframe: "last_30_days",
  conversionMetric: "Hub Session Booked",
  warnings: [],
  flows: {
    totals: sumStats(flowReport),
    rows: buildFlowRows(
      [
        { id: "F1", name: "Plan 1 | Next session not booked", status: "draft", archived: false },
        { id: "F2", name: "Welcome", status: "live", archived: false },
      ],
      flowReport
    ),
  },
  campaigns: {
    totals: sumStats(campaignReport),
    rows: buildCampaignRows([{ id: "C1", name: "December news", sentAt: "2026-12-02T10:00:00Z" }], campaignReport),
  },
});

describe("Klaviyo admin pages", () => {
  beforeEach(() => {
    state.data = response();
    state.error = null;
    state.timeframes = [];
  });

  it("lists every flow with its status and numbers, and opens a flow to show its emails", async () => {
    render(<KlaviyoPerformance page="flows" />);

    expect(screen.getByText("Welcome")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByText("Plan 1 | Next session not booked")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    // 300 sent across the two emails; 120 of 300 opened.
    expect(screen.getAllByText("300").length).toBeGreaterThan(0);
    expect(screen.getAllByText("40%").length).toBeGreaterThan(0);

    expect(screen.queryByText("Welcome email 1")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the emails in Welcome" }));
    expect(screen.getByText("Welcome email 1")).toBeInTheDocument();
    expect(screen.getByText("Welcome email 2")).toBeInTheDocument();
  });

  it("links each flow to Klaviyo in a new tab", () => {
    render(<KlaviyoPerformance page="flows" />);
    const link = screen.getByRole("link", { name: "Open Welcome in Klaviyo" });
    expect(link).toHaveAttribute("href", "https://www.klaviyo.com/flow/F2/edit");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("shows campaigns that sent, with the date", () => {
    render(<KlaviyoPerformance page="campaigns" />);
    expect(screen.getByText("December news")).toBeInTheDocument();
    expect(screen.getByText("2 Dec 2026")).toBeInTheDocument();
    expect(screen.getAllByText("1,000").length).toBeGreaterThan(0);
    expect(screen.queryByText("Welcome")).not.toBeInTheDocument();
  });

  it("says so when no campaign was sent", () => {
    state.data = { ...response(), campaigns: { totals: sumStats([]), rows: [] } };
    render(<KlaviyoPerformance page="campaigns" />);
    expect(screen.getByText("No email campaigns were sent in the last 30 days.")).toBeInTheDocument();
  });

  it("shows Klaviyo's problem in plain words instead of a table", () => {
    state.data = undefined;
    state.error = { type: "server_error", message: "Wait a minute and try again.", retryable: true };
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByText("Couldn't load Klaviyo's numbers")).toBeInTheDocument();
    expect(screen.getByText("Wait a minute and try again.")).toBeInTheDocument();
    expect(screen.queryByText("Flows")).not.toBeInTheDocument();
  });

  it("keeps the tables and says what is missing when Klaviyo refuses a list", () => {
    state.data = { ...response(), warnings: ["Klaviyo did not accept the list of campaigns (400)."] };
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByText("Some details are missing")).toBeInTheDocument();
    expect(screen.getByText("Klaviyo did not accept the list of campaigns (400).")).toBeInTheDocument();
    expect(screen.getByText("Welcome")).toBeInTheDocument();
  });

  it("starts on the last 30 days", () => {
    render(<KlaviyoPerformance page="flows" />);
    expect(state.timeframes[0]).toBe("last_30_days");
  });
});
