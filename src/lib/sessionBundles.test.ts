import { describe, expect, it } from "vitest";
import {
  SESSION_BUNDLES,
  bundleSaving,
  bundlesInCategory,
  formatEuro,
  lowestPerSessionPrice,
  maxBundleSaving,
} from "./sessionBundles";
import { DEFAULT_SINGLE_PRICE } from "./booking/plans";

describe("bundle savings", () => {
  it("are worked out from the bundle price and the single-session price", () => {
    for (const bundle of SESSION_BUNDLES) {
      expect(bundle.savings).toBe(bundle.sessions * bundle.individualPrice - bundle.price);
      expect(bundle.savings).toBeGreaterThan(0);
    }
  });

  it("compare against the same single price the booking wizard charges", () => {
    for (const bundle of SESSION_BUNDLES) {
      expect(bundle.individualPrice).toBe(DEFAULT_SINGLE_PRICE[bundle.category]);
    }
  });

  it("match today's prices (and fettle.ie's pricing page)", () => {
    const byCategory = (category: "individual" | "youth" | "couples") =>
      bundlesInCategory(category).map((b) => [b.sessions, formatEuro(b.savings)]);

    expect(byCategory("individual")).toEqual([[3, "€13.50"], [6, "€42"], [9, "€90"]]);
    expect(byCategory("youth")).toEqual([[3, "€50"], [5, "€75"]]);
    expect(byCategory("couples")).toEqual([[3, "€60"], [5, "€100"]]);
  });

  it("round to the cent", () => {
    expect(bundleSaving({ sessions: 3, individualPrice: 95.1, price: 271.5 })).toBe(13.8);
  });

  it("give the 'up to' and 'from' figures for a set of bundles", () => {
    expect(maxBundleSaving(bundlesInCategory("individual"))).toBe(90);
    expect(maxBundleSaving(SESSION_BUNDLES)).toBe(100);
    expect(maxBundleSaving([])).toBe(0);
    expect(lowestPerSessionPrice(bundlesInCategory("individual"))).toBe(85);
  });
});
