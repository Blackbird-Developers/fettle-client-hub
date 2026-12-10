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
  bookings: undefined as unknown,
  bookingsError: null as unknown,
}));

vi.mock("@/hooks/useAdmin", () => ({
  useKlaviyoPerformance: (timeframe: string) => {
    state.timeframes.push(timeframe);
    return { data: state.data, error: state.error, isLoading: false, isFetching: false, refetch: vi.fn() };
  },
  useKlaviyoBookings: () => ({ data: state.bookings, error: state.bookingsError, refetch: vi.fn() }),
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
    state.bookings = undefined;
    state.bookingsError = null;
  });

  const bookings = () => ({
    generatedAt: "2026-12-09T10:00:00Z",
    timeframe: "last_30_days",
    basis: "opened_or_clicked",
    windowDays: 5,
    warnings: [],
    byMessage: {
      M1: { people: 6, afterClick: 2, services: { individual: 5, intro: 1 }, clickServices: { individual: 2 } },
      M2: { people: 1, afterClick: 0, services: { couples: 1 }, clickServices: {} },
      C1: { people: 19, afterClick: 4, services: { individual: 20 }, clickServices: { individual: 5 } },
    },
    byFlow: {
      F2: { people: 7, afterClick: 2, services: { individual: 5, intro: 1, couples: 1 }, clickServices: { individual: 2 } },
    },
    byCampaign: {},
    flows: { people: 7, afterClick: 2, services: { individual: 5, intro: 1, couples: 1 }, clickServices: { individual: 2 } },
    campaigns: { people: 19, afterClick: 4, services: { individual: 20 }, clickServices: { individual: 5 } },
  });

  it("shows the hub's own counts after opening and after a click, side by side", async () => {
    state.bookings = bookings();
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByRole("columnheader", { name: "Booked after opening" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Booked after a click" })).toBeInTheDocument();
    // Tiles: 7 people after opening, 2 after a click.
    expect(screen.getByText("people, 7 sessions")).toBeInTheDocument();
    expect(screen.getByText("people, 2 sessions")).toBeInTheDocument();
    // The flow's row.
    expect(screen.getByText("7 people")).toBeInTheDocument();
    expect(screen.getByText("2 people")).toBeInTheDocument();
    expect(
      screen.getByText("After opening: 7 sessions: 5 individual therapy, 1 free intro call, 1 couples therapy")
    ).toBeInTheDocument();
    expect(screen.getByText("After a click: 2 sessions: 2 individual therapy")).toBeInTheDocument();
    // Klaviyo's own count (12) is not used.
    expect(screen.queryByText("(12)")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the emails in Welcome" }));
    expect(screen.getByText("After opening: 1 session: 1 couples therapy")).toBeInTheDocument();
  });

  it("shows both counts for a campaign", () => {
    state.bookings = bookings();
    render(<KlaviyoPerformance page="campaigns" />);
    expect(screen.getByText("19 people")).toBeInTheDocument();
    expect(screen.getByText("4 people")).toBeInTheDocument();
    expect(screen.getByText("After a click: 5 sessions: 5 individual therapy")).toBeInTheDocument();
  });

  it("shows only the click count when opens were not read", () => {
    state.bookings = { ...bookings(), basis: "clicked" };
    render(<KlaviyoPerformance page="campaigns" />);
    expect(screen.getByText("Not counted over 12 months")).toBeInTheDocument();
    expect(screen.queryByText("19 people")).not.toBeInTheDocument();
    expect(screen.getByText("4 people")).toBeInTheDocument();
  });

  it("shows the tables while bookings are still being counted", () => {
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByText("Welcome")).toBeInTheDocument();
    expect(screen.getAllByText("Counting from the hub's bookings")).toHaveLength(2);
    expect(screen.queryByText("(12)")).not.toBeInTheDocument();
  });

  it("does not break when an older function answers with the tables instead of the counts", () => {
    state.bookings = response();
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByText("Welcome")).toBeInTheDocument();
    expect(screen.getAllByText("Could not be counted")).toHaveLength(2);
  });

  it("keeps the tables and says so when bookings can't be counted", () => {
    state.bookingsError = { type: "server_error", message: "The key can't read opens and clicks.", retryable: false };
    render(<KlaviyoPerformance page="flows" />);
    expect(screen.getByText('"Booked after" could not be counted')).toBeInTheDocument();
    expect(screen.getByText("The key can't read opens and clicks.")).toBeInTheDocument();
    expect(screen.getByText("Welcome")).toBeInTheDocument();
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
