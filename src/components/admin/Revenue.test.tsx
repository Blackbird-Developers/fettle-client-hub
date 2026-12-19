// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { revenueReport, type RevenuePayment } from "../../../supabase/functions/admin-analytics/revenue";
import type { RevenueResponse } from "@/lib/adminRevenue";
import { RevenueBody } from "./Revenue";

vi.mock("@/hooks/useAdmin", () => ({ useAdminRevenue: () => ({}) }));

// Sample data only. Noon on 16 December: half the month gone.
const NOW = Date.parse("2026-12-16T12:00:00Z");
/** euros taken, Stripe fee in euros. */
const pay = (email: string | null, iso: string, euros: number, fee = 0): RevenuePayment => ({
  at: Date.parse(iso),
  email,
  gross: euros * 100,
  refunded: 0,
  fee: fee * 100,
});

function response(
  payments: RevenuePayment[],
  range = { from: "2026-12-01", to: "2026-12-16" },
  compareRange: { from: string; to: string } | null = { from: "2026-11-01", to: "2026-11-16" }
): RevenueResponse {
  return {
    generatedAt: "2026-12-16T12:00:00Z",
    ...revenueReport({ payments, orders: [], histories: [], params: { range, compareRange }, now: NOW }),
    payments: { lastRefreshedAt: "2026-12-16T11:30:00Z", copiedFrom: null, refundsIncluded: true, feesRead: true },
  };
}

const PAYMENTS = [
  // An existing client: started in October.
  pay("old@example.com", "2026-10-05T10:00:00Z", 1_000, 20),
  pay("old@example.com", "2026-11-05T10:00:00Z", 20_000, 300),
  pay("old@example.com", "2026-12-05T10:00:00Z", 18_300, 300),
  // A new client this month.
  pay("new@example.com", "2026-12-06T10:00:00Z", 6_100, 100),
  pay(null, "2026-12-07T10:00:00Z", 1_000),
];
const sample = response(PAYMENTS);

const tile = (label: string) => screen.getAllByText(label)[0]!.closest("div")!.parentElement!;

describe("RevenueBody", () => {
  it("shows net revenue for the picked dates against the comparison", () => {
    render(<RevenueBody data={sample} />);
    expect(screen.getByText("1–16 Dec 2026")).toBeInTheDocument();
    expect(screen.getByText("Compared with 1–16 Nov 2026.")).toBeInTheDocument();
    expect(within(tile("Net revenue")).getByText("€25,000")).toBeInTheDocument();
    expect(within(tile("Net revenue")).getByText("+€5,300 (+27%) vs €19,700")).toBeInTheDocument();
    expect(within(tile("New clients")).getByText("€6,000")).toBeInTheDocument();
    expect(within(tile("Recurring")).getByText("€18,000")).toBeInTheDocument();
    expect(screen.getByLabelText("How net revenue adds up")).toHaveTextContent(
      "Taken €25,400 · refunds −€0 · Stripe fees −€400 · net revenue €25,000"
    );
  });

  it("sets the dates against their share of the target and the monthly pace", () => {
    render(<RevenueBody data={sample} />);
    // 16 of December's 31 days, 15.5 of them gone by noon on the 16th.
    expect(within(tile("Target for these dates")).getByText("€30,968")).toBeInTheDocument();
    expect(within(tile("Against the target so far")).getByText("83%")).toBeInTheDocument();
    expect(within(tile("Against the target so far")).getByText("€5,000 short of the target so far")).toBeInTheDocument();
    // The same as the run rate for dates in this month.
    expect(within(tile("Monthly pace")).getByText("€50,000")).toBeInTheDocument();
  });

  it("charts the dates day by day with every day in the table", () => {
    render(<RevenueBody data={sample} />);
    expect(screen.getByText("Day by day")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Net revenue by period" });
    expect(within(table).getAllByRole("row")).toHaveLength(17);
    const fifth = within(table).getByText("Sat 5 Dec 2026").closest("tr")!;
    expect(within(fifth).getAllByText("€18,000")).toHaveLength(2);
    expect(within(fifth).getByText("−€300")).toBeInTheDocument();
    expect(within(table).getByText("Wed 16 Dec 2026 so far")).toBeInTheDocument();
  });

  it("charts a year month by month", () => {
    render(<RevenueBody data={response(PAYMENTS, { from: "2026-01-01", to: "2026-12-16" }, null)} />);
    expect(screen.getByText("Month by month")).toBeInTheDocument();
    expect(screen.getByText("Turn on a comparison in the date picker to see changes.")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Net revenue by period" });
    expect(within(table).getByText("November 2026")).toBeInTheDocument();
    expect(within(table).getByText("December 2026 so far")).toBeInTheDocument();
  });

  it("keeps tracking this month against the target whatever the dates", () => {
    render(<RevenueBody data={response(PAYMENTS, { from: "2026-01-01", to: "2026-06-30" }, null)} />);
    expect(screen.getByText("December against the €60,000 target")).toBeInTheDocument();
    expect(within(tile("Run rate")).getByText("€50,000")).toBeInTheDocument();
    expect(screen.getByText("On pace to miss the target by €10,000")).toBeInTheDocument();
  });

  it("says when Stripe fees aren't in yet", () => {
    const missing = response([...PAYMENTS, { ...pay("late@example.com", "2026-12-08T10:00:00Z", 95), fee: null }]);
    render(<RevenueBody data={missing} />);
    expect(screen.getByText("Stripe fees aren't in yet for 1 payment in these dates")).toBeInTheDocument();
  });

  it("says when Acuity orders couldn't be read", () => {
    render(<RevenueBody data={{ ...sample, matching: { ...sample.matching, ordersRead: false } }} />);
    expect(screen.getByText(/couldn't be read just now/)).toBeInTheDocument();
  });
});
