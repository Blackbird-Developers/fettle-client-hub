// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  PACKAGES_INTENT_KEY,
  PACKAGES_INTENT_TTL_MS,
  getAndClearPackagesIntent,
  hasPackagesIntent,
  setPackagesIntent,
} from "./packagesIntent";

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("packages intent", () => {
  it("is kept in localStorage, so the tab the verification email opens can see it", () => {
    setPackagesIntent(NOW);

    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBe(JSON.stringify({ at: NOW }));
    expect(sessionStorage.length).toBe(0);
  });

  it("can be checked without using it up, then is used once", () => {
    setPackagesIntent(NOW);

    expect(hasPackagesIntent(NOW + 1000)).toBe(true);
    expect(hasPackagesIntent(NOW + 1000)).toBe(true);
    expect(getAndClearPackagesIntent(NOW + 2000)).toBe(true);
    expect(getAndClearPackagesIntent(NOW + 3000)).toBe(false);
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBeNull();
  });

  it("lasts 7 days, like the therapy-page bundle links", () => {
    setPackagesIntent(NOW);
    expect(hasPackagesIntent(NOW + PACKAGES_INTENT_TTL_MS)).toBe(true);
    expect(PACKAGES_INTENT_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);

    expect(hasPackagesIntent(NOW + PACKAGES_INTENT_TTL_MS + 1)).toBe(false);
    expect(getAndClearPackagesIntent(NOW + PACKAGES_INTENT_TTL_MS + 1)).toBe(false);
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBeNull();
  });

  it("ignores a timestamp from the future and anything malformed, and clears it", () => {
    setPackagesIntent(NOW + 10 * 60_000);
    expect(hasPackagesIntent(NOW)).toBe(false);
    expect(getAndClearPackagesIntent(NOW)).toBe(false);

    for (const raw of ["not json", "null", "{}", '{"at":"yesterday"}']) {
      localStorage.setItem(PACKAGES_INTENT_KEY, raw);
      expect(hasPackagesIntent(NOW)).toBe(false);
      expect(getAndClearPackagesIntent(NOW)).toBe(false);
      expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBeNull();
    }
  });

  it("still honours the flag an older version of the page left in sessionStorage", () => {
    sessionStorage.setItem("show-packages-modal", "true");

    expect(getAndClearPackagesIntent(NOW)).toBe(true);
    expect(sessionStorage.getItem("show-packages-modal")).toBeNull();
    expect(getAndClearPackagesIntent(NOW)).toBe(false);
  });
});
