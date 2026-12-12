import { describe, expect, it } from "vitest";
import { estimateClaims, suggestedSessions } from "./insuranceEstimate";
import { coverFor, findPlan } from "../../supabase/functions/_shared/insurance.ts";

const prime = findPlan("laya", "Prime")!;

describe("estimateClaims", () => {
  it("matches the prototype's Laya Prime example: 20 sessions, €40 back each, before the excess", () => {
    const e = estimateClaims(coverFor(prime), 95, 20);
    expect(e.paid).toBe(1900);
    expect(e.total).toBe(800);
    expect(e.net).toBe(1100);
    expect(e.netPerSession).toBe(55);
    expect(e.uncovered).toBe(0);
  });

  it("takes the excess from the first refunds", () => {
    const e = estimateClaims(coverFor(prime), 95, 3, { excess: 10 });
    expect(e.refunds).toEqual([30, 40, 40]);
    expect(e.excessUsed).toBe(10);
    expect(e.total).toBe(110);
  });

  it("stops refunding past the plan's yearly visits", () => {
    const e = estimateClaims({ kind: "fixed", amount: 25, visits: 3 }, 95, 5);
    expect(e.refunds).toEqual([25, 25, 25, 0, 0]);
    expect(e.uncovered).toBe(2);
  });

  it("pays a share of the fee up to the plan's maximum", () => {
    const cover = { kind: "percent" as const, percent: 0.5, max: 40, visits: 12 };
    expect(estimateClaims(cover, 95, 1).total).toBe(40);
    expect(estimateClaims(cover, 85, 1).total).toBe(40);
    expect(estimateClaims({ ...cover, max: undefined }, 88, 1).total).toBe(44);
  });

  it("caps refunds at the yearly limit and says so", () => {
    const e = estimateClaims({ kind: "percent", percent: 0.5, visits: 12, yearlyCap: 100 }, 95, 3);
    expect(e.refunds).toEqual([47.5, 47.5, 5]);
    expect(e.total).toBe(100);
    expect(e.limitedBy).toBe(100);
    expect(estimateClaims(coverFor(prime), 95, 2).limitedBy).toBeNull();
  });

  it("uses the lower of the benefit's cap and the out-patient limit", () => {
    const e = estimateClaims({ kind: "fixed", amount: 40, visits: 20, yearlyCap: 1000 }, 95, 20, { outpatientLimit: 500 });
    expect(e.total).toBe(500);
    expect(e.limitedBy).toBe(500);
  });

  it("refunds nothing without cover", () => {
    for (const cover of [false, null] as const) {
      const e = estimateClaims(cover, 95, 6, { excess: 50 });
      expect(e.total).toBe(0);
      expect(e.net).toBe(570);
      expect(e.excessUsed).toBe(0);
      expect(e.uncovered).toBe(0);
    }
  });

  it("keeps cents for bundle prices", () => {
    const e = estimateClaims({ kind: "percent", percent: 0.5, visits: null }, 325 / 3, 3);
    expect(e.refunds).toEqual([54.17, 54.17, 54.17]);
    expect(e.total).toBe(162.51);
    expect(e.paid).toBe(325);
  });
});

describe("suggestedSessions", () => {
  it("uses the plan's yearly visits", () => {
    expect(suggestedSessions(coverFor(prime), 95)).toEqual({ sessions: 20, reason: "visits" });
  });

  it("stops where the yearly limit runs out", () => {
    expect(suggestedSessions({ kind: "percent", percent: 0.5, visits: 12, yearlyCap: 200 }, 95)).toEqual({ sessions: 5, reason: "limit" });
  });

  it("suggests 12 with no visit limit and 6 with no cover", () => {
    expect(suggestedSessions({ kind: "percent", percent: 0.5, visits: null }, 95)).toEqual({ sessions: 12, reason: "no-limit" });
    expect(suggestedSessions(false, 95)).toEqual({ sessions: 6, reason: "no-cover" });
    expect(suggestedSessions(null, 95)).toEqual({ sessions: 6, reason: "no-cover" });
  });
});
