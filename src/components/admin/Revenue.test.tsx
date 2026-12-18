// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { revenueReport, type RevenuePayment } from "../../../supabase/functions/admin-analytics/revenue";
import type { RevenueResponse } from "@/lib/adminRevenue";
import type { DateRangeValue } from "@/lib/datePresets";
import { RevenueBody } from "./Revenue";

vi.mock("@/hooks/useAdmin", () => ({ useAdminRevenue: () => ({}) }));

// Sample data only. Noon on 16 December: half the month gone.
const NOW = Date.parse("2026-12-16T12:00:00Z");
const pay = (email: string | null, iso: string, euros: number): RevenuePayment => ({ at: Date.parse(iso), email, amount: euros * 100 });

const DATES: DateRangeValue = {
  preset: "custom",
  range: { from: "2026-12-01", to: "2026-12-16" },
  compare: { preset: "custom", range: { from: "2026-11-01", to: "2026-11-16" } },
};

function response(payments: RevenuePayment[]): RevenueResponse {
  return {
    generatedAt: "2026-12-16T12:00:00Z",
    ...revenueReport({
      payments,
      orders: [],
      histories: [],
      params: { range: DATES.range, compareRange: DATES.compare!.range },
      now: NOW,
    }),
    payments: { lastRefreshedAt: "2026-12-16T11:30:00Z", copiedFrom: null, refundsIncluded: true },
  };
}

const sample = response([
  // An existing client: started in October.
  pay("old@example.com", "2026-10-05T10:00:00Z", 1_000),
  pay("old@example.com", "2026-11-05T10:00:00Z", 20_000),
  pay("old@example.com", "2026-12-05T10:00:00Z", 18_000),
  // A new client this month.
  pay("new@example.com", "2026-12-06T10:00:00Z", 6_000),
  pay(null, "2026-12-07T10:00:00Z", 1_000),
]);

function renderBody(data = sample) {
  return render(<RevenueBody data={data} dates={DATES} onDatesChange={() => {}} today="2026-12-16" />);
}

describe("RevenueBody", () => {
  it("shows this month so far, its run rate and where it stands against the target", () => {
    renderBody();
    expect(screen.getByText("December so far")).toBeInTheDocument();
    const tile = (label: string) => screen.getAllByText(label)[0]!.closest("div")!.parentElement!;
    expect(within(tile("Revenue so far")).getByText("€25,000")).toBeInTheDocument();
    expect(within(tile("Run rate")).getByText("€50,000")).toBeInTheDocument();
    expect(within(tile("Towards the target")).getByText("42%")).toBeInTheDocument();
    expect(screen.getByText("On pace to miss the target by €10,000")).toBeInTheDocument();
    // €35,000 to go over 15.5 days.
    expect(within(tile("Needed a day")).getByText("€2,258")).toBeInTheDocument();
  });

  it("splits new clients from recurring revenue", () => {
    renderBody();
    expect(screen.getAllByText("€6,000").length).toBeGreaterThan(0);
    expect(screen.getAllByText("€18,000").length).toBeGreaterThan(0);
    expect(screen.getByText(/1 client in their first month/)).toBeInTheDocument();
  });

  it("lists every month in the table, this month marked so far", () => {
    renderBody();
    const table = screen.getByRole("table", { name: "Revenue by month" });
    expect(within(table).getByText("December 2026 so far")).toBeInTheDocument();
    const november = within(table).getByText("November 2026").closest("tr")!;
    // Recurring and the total.
    expect(within(november).getAllByText("€20,000")).toHaveLength(2);
    expect(within(november).getByText("−€40,000")).toBeInTheDocument();
  });

  it("compares the picked dates with the period before", () => {
    renderBody();
    expect(screen.getByText("Compare periods")).toBeInTheDocument();
    expect(screen.getByText("+€5,000 (+25%) vs €20,000 before")).toBeInTheDocument();
  });

  it("says when Acuity orders couldn't be read", () => {
    renderBody({ ...sample, matching: { ...sample.matching, ordersRead: false } });
    expect(screen.getByText(/couldn't be read just now/)).toBeInTheDocument();
  });
});
