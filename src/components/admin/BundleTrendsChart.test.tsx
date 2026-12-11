// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { BundleTrendMonth, BundleTrends } from "../../../supabase/functions/admin-bundles/trends.ts";
import { BundleTrendsChart } from "./BundleTrendsChart";

afterEach(cleanup);

const month = (m: string, over: Partial<BundleTrendMonth> = {}): BundleTrendMonth => ({
  month: m,
  partial: false,
  active: 40,
  stalled: 6,
  notStarted: 3,
  utilisation: 45,
  unusedCredits: 120,
  bought: 9,
  repeatBought: 2,
  usedUp: 5,
  expiredWithCredits: 1,
  creditsLost: 2,
  sessions: 52,
  members: 38,
  sessionsPerMember: 1.4,
  ...over,
});

const trends: BundleTrends = {
  months: [month("2026-10"), month("2026-11", { active: 44, stalled: 8 }), month("2026-12", { partial: true, utilisation: null })],
  undated: 2,
};

describe("BundleTrendsChart", () => {
  it("says the figures come after the next rebuild when the snapshot has none", () => {
    render(<BundleTrendsChart trends={undefined} />);
    expect(screen.getByText(/appear after the next hourly rebuild/)).toBeTruthy();
  });

  it("switches views and lists every month in the table, newest first", async () => {
    const user = userEvent.setup();
    render(<BundleTrendsChart trends={trends} />);

    expect(screen.getByRole("button", { name: "Stalled" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Utilisation and usage" }));
    expect(screen.getByRole("button", { name: "Sessions per member" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stalled" })).toBeNull();
    expect(screen.getByText(/2 bundle\(s\) with no purchase date/)).toBeTruthy();

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows[1]!.textContent).toContain("December 2026 (so far)");
    expect(rows[1]!.textContent).toContain("–");
    expect(rows[2]!.textContent).toContain("November 2026");
    expect(rows[2]!.textContent).toContain("44");
  });

  it("shows bundles finished each month next to bought, in the chart and the table", () => {
    render(<BundleTrendsChart trends={trends} />);
    expect(screen.getByRole("button", { name: "Finished" })).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Finished")).toBeTruthy();
    // 5 used up + 1 expired with credits
    const november = within(table).getAllByRole("row")[2]!;
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(within(november).getAllByRole("cell")[headers.indexOf("Finished")]!.textContent).toBe("6");
  });

  it("hides a line from the legend", async () => {
    const user = userEvent.setup();
    render(<BundleTrendsChart trends={trends} />);
    const stalled = screen.getByRole("button", { name: "Stalled" });
    await user.click(stalled);
    expect(stalled.getAttribute("aria-pressed")).toBe("false");
  });
});
