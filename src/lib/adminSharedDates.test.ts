// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fitSharedDates,
  getSharedAdminDates,
  parseSharedDates,
  resetSharedAdminDates,
  setSharedAdminDates,
  subscribeSharedAdminDates,
} from "./adminSharedDates";
import { LIST_PRESETS, type DateRangeValue, presetValue } from "./datePresets";

const TODAY = "2026-12-17";
const PROGRESSION = ["today", "yesterday", "thisWeek", "lastWeek", "last7", "last14", "last28", "last30"] as const;

afterEach(resetSharedAdminDates);

describe("fitSharedDates", () => {
  it("moves a preset on with today", () => {
    const picked = presetValue("last7", "2026-12-10");
    expect(fitSharedDates(picked, { today: TODAY, presets: PROGRESSION })).toEqual({
      preset: "last7",
      range: { from: "2026-12-11", to: TODAY },
      compare: null,
    });
  });

  it("keeps custom dates as picked", () => {
    const picked: DateRangeValue = { preset: "custom", range: { from: "2026-12-01", to: "2026-12-16" }, compare: null };
    expect(fitSharedDates(picked, { today: TODAY, presets: PROGRESSION })).toEqual(picked);
  });

  it("starts a longer range on the page's first day, named by the days it covers", () => {
    // Progression only has the last 30 days: the Overview's last 3 months becomes the last 30 days.
    const picked = presetValue("last3Months", TODAY);
    expect(fitSharedDates(picked, { today: TODAY, min: "2026-11-18", presets: PROGRESSION })).toEqual({
      preset: "last30",
      range: { from: "2026-11-18", to: TODAY },
      compare: null,
    });
  });

  it("keeps the preset's name where the page's picker starts it on its first day", () => {
    const picked = presetValue("allTime", TODAY);
    expect(fitSharedDates(picked, { today: TODAY, min: "2026-03-02", presets: LIST_PRESETS, clampPresets: true })).toEqual({
      preset: "allTime",
      range: { from: "2026-03-02", to: TODAY },
      compare: null,
    });
  });

  it("calls a clamped range custom when no offered preset matches it", () => {
    const picked: DateRangeValue = { preset: "custom", range: { from: "2026-10-01", to: "2026-12-01" }, compare: null };
    expect(fitSharedDates(picked, { today: TODAY, min: "2026-11-18", presets: PROGRESSION })).toEqual({
      preset: "custom",
      range: { from: "2026-11-18", to: "2026-12-01" },
      compare: null,
    });
  });

  it("gives null when none of the dates can be shown", () => {
    const picked: DateRangeValue = { preset: "custom", range: { from: "2026-09-01", to: "2026-09-30" }, compare: null };
    expect(fitSharedDates(picked, { today: TODAY, min: "2026-11-18", presets: PROGRESSION })).toBeNull();
    const future: DateRangeValue = { preset: "custom", range: { from: "2026-12-20", to: "2026-12-21" }, compare: null };
    expect(fitSharedDates(future, { today: TODAY, presets: PROGRESSION })).toBeNull();
  });

  it("stops custom dates at today", () => {
    const picked: DateRangeValue = { preset: "custom", range: { from: "2026-12-10", to: "2026-12-20" }, compare: null };
    expect(fitSharedDates(picked, { today: TODAY, presets: PROGRESSION })?.range).toEqual({ from: "2026-12-10", to: TODAY });
  });

  it("moves a preset comparison with the range it's fitted to", () => {
    const picked: DateRangeValue = {
      ...presetValue("last3Months", TODAY),
      compare: { preset: "previous", range: { from: "2026-06-17", to: "2026-09-16" } },
    };
    expect(fitSharedDates(picked, { today: TODAY, min: "2026-11-18", presets: PROGRESSION })?.compare).toEqual({
      preset: "previous",
      range: { from: "2026-10-19", to: "2026-11-17" },
    });
  });

  it("keeps a custom comparison as picked, and drops it where the page has none", () => {
    const compare = { preset: "custom" as const, range: { from: "2025-12-01", to: "2025-12-16" } };
    const picked: DateRangeValue = { preset: "custom", range: { from: "2026-12-01", to: "2026-12-16" }, compare };
    expect(fitSharedDates(picked, { today: TODAY, presets: PROGRESSION })?.compare).toEqual(compare);
    expect(fitSharedDates(picked, { today: TODAY, presets: PROGRESSION, allowCompare: false })?.compare).toBeNull();
  });
});

describe("parseSharedDates", () => {
  it("reads back a stored value", () => {
    const value: DateRangeValue = {
      preset: "custom",
      range: { from: "2026-12-01", to: "2026-12-16" },
      compare: { preset: "previousYear", range: { from: "2025-12-01", to: "2025-12-16" } },
    };
    expect(parseSharedDates(JSON.stringify(value))).toEqual(value);
  });

  it.each([
    ["nothing", null],
    ["not JSON", "{"],
    ["an unknown preset", JSON.stringify({ preset: "forever", range: { from: "2026-12-01", to: "2026-12-02" }, compare: null })],
    ["a bad day", JSON.stringify({ preset: "custom", range: { from: "2026-02-30", to: "2026-03-02" }, compare: null })],
    ["a backwards range", JSON.stringify({ preset: "custom", range: { from: "2026-12-02", to: "2026-12-01" }, compare: null })],
    ["a bad comparison", JSON.stringify({ preset: "last7", range: { from: "2026-12-11", to: "2026-12-17" }, compare: { preset: "x" } })],
  ])("ignores %s", (_label, raw) => {
    expect(parseSharedDates(raw)).toBeNull();
  });
});

describe("the shared value", () => {
  it("is empty until dates are picked, then shared and stored for this tab", () => {
    expect(getSharedAdminDates()).toBeNull();
    const listener = vi.fn();
    const unsubscribe = subscribeSharedAdminDates(listener);
    const value = presetValue("last14", TODAY);

    setSharedAdminDates(value);

    expect(getSharedAdminDates()).toEqual(value);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(parseSharedDates(window.sessionStorage.getItem("fettle-admin-dates"))).toEqual(value);
    unsubscribe();
  });

  it("survives a reload from sessionStorage", () => {
    const value = presetValue("lastWeek", TODAY);
    window.sessionStorage.setItem("fettle-admin-dates", JSON.stringify(value));
    expect(getSharedAdminDates()).toEqual(value);
  });
});
