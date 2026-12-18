import { describe, expect, it } from "vitest";
import {
  chartRows,
  count,
  euros,
  eurosChange,
  isRevenueResponse,
  monthName,
  monthsAtTarget,
  revenueQuery,
  revenueTone,
  samePointLabel,
  shortMonth,
  targetStatus,
  type RevenueMonth,
  type ThisMonth,
} from "./adminRevenue";

const totals = (total: number) => ({ total, new: 0, recurring: total, unmatched: 0, payments: 1, newClients: 0, returningClients: 1 });

describe("adminRevenue helpers", () => {
  it("formats euros and changes", () => {
    expect(euros(26627.4)).toBe("€26,627");
    expect(euros(-50)).toBe("−€50");
    expect(count(1, "client")).toBe("1 client");
    expect(count(1200, "payment")).toBe("1,200 payments");
    expect(eurosChange(1100, 1000)).toBe("+€100 (+10%)");
    expect(eurosChange(900, 1000)).toBe("−€100 (−10%)");
    expect(eurosChange(100, 0)).toBe("+€100");
    expect(eurosChange(100, null)).toBeNull();
    expect(revenueTone(1100, 1000)).toBe("up");
    expect(revenueTone(900, 1000)).toBe("down");
    expect(revenueTone(900, null)).toBe("neutral");
  });

  it("names months", () => {
    expect(monthName("2026-12-01")).toBe("December");
    expect(monthName("2025-12-01", true)).toBe("December 2025");
    expect(shortMonth("2025-12-01")).toBe("Dec 25");
    expect(samePointLabel("2026-11-01", "2026-12-18")).toBe("1–18 Nov");
    expect(samePointLabel("2025-12-01", "2026-12-18")).toBe("1–18 Dec 2025");
    // February has no 31st.
    expect(samePointLabel("2026-02-01", "2026-03-31")).toBe("1–28 Feb");
  });

  it("builds the query with or without a comparison", () => {
    const range = { from: "2026-12-01", to: "2026-12-18" };
    expect(revenueQuery({ preset: "thisMonth", range, compare: null })).toBe("action=revenue&from=2026-12-01&to=2026-12-18");
    expect(revenueQuery({ preset: "thisMonth", range, compare: { preset: "previous", range: { from: "2026-11-13", to: "2026-11-30" } } })).toBe(
      "action=revenue&from=2026-12-01&to=2026-12-18&cfrom=2026-11-13&cto=2026-11-30"
    );
  });

  it("puts the run rate on top of this month only", () => {
    const months: RevenueMonth[] = [
      { month: "2026-11-01", totals: totals(45_000), complete: true },
      { month: "2026-12-01", totals: totals(30_000), complete: false },
    ];
    const current = { runRate: { total: 58_000 } } as ThisMonth;
    expect(chartRows(months, current).map((r) => [r.label, r.projected])).toEqual([
      ["Nov 26", 0],
      ["Dec 26", 28_000],
    ]);
    expect(monthsAtTarget(months, 40_000)).toEqual({ hit: 1, of: 1 });
  });

  it("says where the month stands against the target", () => {
    const month = (soFar: number, runRate: number) => ({ soFar: totals(soFar), runRate: { total: runRate }, target: 60_000 }) as ThisMonth;
    expect(targetStatus(month(30_000, 55_000))).toEqual({ text: "On pace to miss the target by €5,000", tone: "down" });
    expect(targetStatus(month(30_000, 62_000))).toEqual({ text: "On pace to beat the target by €2,000", tone: "up" });
    expect(targetStatus(month(61_000, 70_000))).toEqual({ text: "Target reached: €1,000 over", tone: "up" });
  });

  it("spots a response from before the Revenue page", () => {
    expect(isRevenueResponse({ generatedAt: "x", sessions: [] })).toBe(false);
    expect(isRevenueResponse({ thisMonth: {}, months: [], totals: {}, target: 60000 })).toBe(true);
  });
});
