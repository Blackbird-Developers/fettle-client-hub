import { describe, expect, it } from "vitest";
import {
  axisTicks,
  bucketLabel,
  bucketTitle,
  bucketsAtTarget,
  chartRows,
  count,
  euros,
  eurosChange,
  isRevenueResponse,
  monthName,
  periodStatus,
  rangeLabel,
  revenueQuery,
  revenueTone,
  samePointLabel,
  targetStatus,
  type PeriodSummary,
  type RevenueBucket,
  type ThisMonth,
} from "./adminRevenue";

const totals = (net: number) => ({
  net,
  new: 0,
  recurring: net,
  unmatched: 0,
  gross: net,
  refunds: 0,
  fees: 0,
  payments: 1,
  feesMissing: 0,
  newClients: 0,
  returningClients: 1,
});
const bucket = (start: string, end: string, net: number, over: Partial<RevenueBucket> = {}): RevenueBucket => ({
  start,
  end,
  totals: totals(net),
  target: 60_000,
  complete: true,
  projected: 0,
  fullTarget: 60_000,
  ...over,
});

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
    expect(eurosChange(100_970, 101_378)).toBe("−€408 (−0.4%)");
    expect(eurosChange(1000, 1000)).toBe("±€0 (±0%)");
    expect(revenueTone(1100, 1000)).toBe("up");
    expect(revenueTone(900, 1000)).toBe("down");
    expect(revenueTone(900, null)).toBe("neutral");
  });

  it("spaces the chart's axis evenly", () => {
    expect(axisTicks(69_300)).toEqual([0, 20_000, 40_000, 60_000, 80_000]);
    expect(axisTicks(52_000)).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000, 60_000]);
    expect(axisTicks(3_400)).toEqual([0, 1_000, 2_000, 3_000, 4_000]);
    expect(axisTicks(1)).toEqual([0, 100]);
  });

  it("names months and ranges", () => {
    expect(monthName("2026-12-01")).toBe("December");
    expect(monthName("2025-12-01", true)).toBe("December 2025");
    expect(samePointLabel("2026-11-01", "2026-12-18")).toBe("1–18 Nov");
    expect(samePointLabel("2025-12-01", "2026-12-18")).toBe("1–18 Dec 2025");
    expect(samePointLabel("2026-02-01", "2026-03-31")).toBe("1–28 Feb");
    expect(rangeLabel({ from: "2026-12-01", to: "2026-12-18" })).toBe("1–18 Dec 2026");
    expect(rangeLabel({ from: "2026-11-28", to: "2026-12-04" })).toBe("28 Nov – 4 Dec 2026");
    expect(rangeLabel({ from: "2025-12-19", to: "2026-12-18" })).toBe("19 Dec 2025 – 18 Dec 2026");
    expect(rangeLabel({ from: "2026-12-18", to: "2026-12-18" })).toBe("18 Dec 2026");
  });

  it("labels days, weeks and months", () => {
    expect(bucketLabel(bucket("2026-12-15", "2026-12-15", 0), "day")).toBe("Tue 15");
    expect(bucketLabel(bucket("2026-12-14", "2026-12-20", 0), "week")).toBe("w/c 14 Dec");
    expect(bucketLabel(bucket("2026-12-01", "2026-12-31", 0), "month")).toBe("Dec 26");
    expect(bucketTitle(bucket("2026-12-15", "2026-12-15", 0), "day")).toBe("Tue 15 Dec 2026");
    expect(bucketTitle(bucket("2026-11-01", "2026-11-30", 0), "month")).toBe("November 2026");
    // A month cut short by the picked dates shows its dates.
    expect(bucketTitle(bucket("2025-12-19", "2025-12-31", 0), "month")).toBe("19–31 Dec 2025");
  });

  it("builds the query with or without a comparison", () => {
    const range = { from: "2026-12-01", to: "2026-12-18" };
    expect(revenueQuery({ preset: "thisMonth", range, compare: null })).toBe("action=revenue&from=2026-12-01&to=2026-12-18");
    expect(
      revenueQuery({ preset: "thisMonth", range, compare: { preset: "previousMonth", range: { from: "2026-11-01", to: "2026-11-18" } } })
    ).toBe("action=revenue&from=2026-12-01&to=2026-12-18&cfrom=2026-11-01&cto=2026-11-18");
  });

  it("puts the projection on the bucket still going, set against its whole target", () => {
    const rows = chartRows(
      [
        bucket("2026-11-01", "2026-11-30", 45_000),
        bucket("2026-12-01", "2026-12-18", 30_000, { complete: false, projected: 28_000.4, target: 34_839 }),
      ],
      "month"
    );
    expect(rows.map((r) => [r.label, r.projected, r.target])).toEqual([
      ["Nov 26", 0, 60_000],
      ["Dec 26", 28_000, 60_000],
    ]);
    expect(bucketsAtTarget([bucket("2026-10-01", "2026-10-31", 61_000), bucket("2026-11-01", "2026-11-30", 45_000)])).toEqual({
      hit: 1,
      of: 2,
    });
  });

  it("says where this month stands against the target", () => {
    const month = (soFar: number, runRate: number) => ({ soFar: totals(soFar), runRate: { net: runRate }, target: 60_000 }) as ThisMonth;
    expect(targetStatus(month(30_000, 55_000))).toEqual({ text: "On pace to miss the target by €5,000", tone: "down" });
    expect(targetStatus(month(30_000, 62_000))).toEqual({ text: "On pace to beat the target by €2,000", tone: "up" });
    expect(targetStatus(month(61_000, 70_000))).toEqual({ text: "Target reached: €1,000 over", tone: "up" });
  });

  it("says where picked dates stand against their target", () => {
    const period = (net: number, target: number, byNow: number) => ({ totals: totals(net), target, targetByNow: byNow }) as PeriodSummary;
    expect(periodStatus(period(50_000, 60_000, 60_000))).toEqual({ text: "€10,000 short of the target", tone: "down" });
    expect(periodStatus(period(32_000, 60_000, 30_000))).toEqual({ text: "€2,000 over the target so far", tone: "up" });
    expect(periodStatus(period(0, 60_000, 0))).toEqual({ text: "Not started yet", tone: "neutral" });
  });

  it("spots a response from before net revenue and the date picker", () => {
    expect(isRevenueResponse({ thisMonth: {}, months: [], totals: {}, target: 60000 })).toBe(false);
    expect(isRevenueResponse({ thisMonth: {}, period: {}, buckets: [], target: 60000 })).toBe(true);
  });
});
