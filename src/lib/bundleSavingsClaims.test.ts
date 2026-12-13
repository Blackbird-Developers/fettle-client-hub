// Every saving the client is shown must be one a bundle really gives.
// Fails if a figure is typed in again (e.g. "Save 19%") or overstates one.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SESSION_BUNDLES, maxBundleSaving } from "./sessionBundles";
import { helpArticles } from "@/data/helpArticles";
import { CHAT_MACROS } from "./chatMacros";

const REAL_SAVINGS = new Set(SESSION_BUNDLES.map((b) => b.savings));
const MAX_SAVING = maxBundleSaving(SESSION_BUNDLES);

/** "save €42", "Save up to €90", "save €13.50 total" → [{ upTo, amount }]. */
function euroSavingClaims(text: string): { upTo: boolean; amount: number }[] {
  return Array.from(text.matchAll(/save\s+(up to\s+)?€(\d+(?:\.\d{1,2})?)/gi), (m) => ({
    upTo: Boolean(m[1]),
    amount: Number(m[2]),
  }));
}

/** "save up to 19%", "Save 6%": percentage savings claims. */
function percentSavingClaims(text: string): string[] {
  return Array.from(text.matchAll(/save\s+(?:up to\s+)?\d+(?:\.\d+)?\s*%/gi), (m) => m[0]);
}

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("bundle savings shown to clients", () => {
  const helpText = JSON.stringify(helpArticles);
  const macroText = JSON.stringify(CHAT_MACROS);

  it("help articles and chat macros only quote real savings", () => {
    const claims = [...euroSavingClaims(helpText), ...euroSavingClaims(macroText)];
    expect(claims.length).toBeGreaterThan(0);
    for (const claim of claims) {
      expect(claim.amount).toBeLessThanOrEqual(MAX_SAVING);
      if (!claim.upTo) expect(REAL_SAVINGS.has(claim.amount)).toBe(true);
    }
  });

  it("help articles and chat macros make no percentage savings claims", () => {
    expect(percentSavingClaims(helpText)).toEqual([]);
    expect(percentSavingClaims(macroText)).toEqual([]);
  });

  it.each([
    "src/components/dashboard/PackagesPromo.tsx",
    "src/components/booking/BookSessionDropdown.tsx",
  ])("%s works its savings out instead of typing them in", (path) => {
    const text = source(path);
    expect(percentSavingClaims(text)).toEqual([]);
    expect(euroSavingClaims(text)).toEqual([]);
  });
});
