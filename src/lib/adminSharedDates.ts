// One date range (and comparison) shared by the admin's report pages: the
// Overview boards, Churn rate, the Progression tabs, Bundles and Portal
// adoption. Picking dates on one keeps them when moving to another, for as
// long as the browser tab stays open (sessionStorage). Each page fits the
// shared dates to what it can show; call lists and admin pages keep their own.

import {
  COMPARE_PRESETS,
  DATE_PRESETS,
  type DatePresetId,
  type DateRangeValue,
  type DayRange,
  clampToMin,
  compareRange,
  isDay,
  matchingPreset,
  presetRange,
} from "@/lib/datePresets";

/** What one page's date picker allows (its DateRangePicker props). */
export interface DatePickerLimits {
  /** "yyyy-MM-dd". */
  today: string;
  /** Earliest day the page can show. */
  min?: string;
  /** The presets the page's picker offers. */
  presets: readonly DatePresetId[];
  /** The picker's clampPresets: presets reaching back before `min` start on it. */
  clampPresets?: boolean;
  /** False when the page has no comparison. */
  allowCompare?: boolean;
}

const sameRange = (a: DayRange, b: DayRange) => a.from === b.from && a.to === b.to;

/**
 * The shared dates as one page can show them, or null when it can't show any
 * of them (the page then uses its own default).
 *
 * Presets move with today, so "Last 30 days" picked yesterday is still the
 * last 30 days. A range reaching back before the page's earliest day starts on
 * that day instead. A comparison is kept when the page has one, as its own
 * picker would: a preset one moves with the range, a custom one stays.
 */
export function fitSharedDates(shared: DateRangeValue, limits: DatePickerLimits): DateRangeValue | null {
  const { today, min, presets, clampPresets = false, allowCompare = true } = limits;
  const wanted = (shared.preset !== "custom" && presetRange(shared.preset, today)) || shared.range;
  if (wanted.from > today) return null;
  const capped = wanted.to > today ? { from: wanted.from, to: today } : wanted;
  const range = clampToMin(capped, min);
  if (!range) return null;

  // Keep the preset's name when the page offers it and shows its days (or
  // starts it on its first day, as its picker does); otherwise name the days.
  const keepsPreset =
    shared.preset !== "custom" && presets.includes(shared.preset) && (sameRange(range, wanted) || clampPresets);
  const preset = keepsPreset ? shared.preset : matchingPreset(range, today, presets);

  let compare: DateRangeValue["compare"] = null;
  if (allowCompare && shared.compare) {
    const days = shared.compare.preset === "custom" ? shared.compare.range : compareRange(range, shared.compare.preset);
    if (days && days.to <= today) compare = { preset: shared.compare.preset, range: days };
  }
  return { preset, range, compare };
}

// ---------------------------------------------------------------------------
// The shared value: in memory, and in sessionStorage so a reload keeps it.
// ---------------------------------------------------------------------------

const STORAGE_KEY = "fettle-admin-dates";
const DATE_PRESET_IDS = new Set<string>([...DATE_PRESETS.map((preset) => preset.id), "custom"]);
const COMPARE_PRESET_IDS = new Set<string>(COMPARE_PRESETS.map((preset) => preset.id));

const isRange = (value: unknown): value is DayRange => {
  const range = value as DayRange | null;
  return !!range && isDay(range.from) && isDay(range.to) && range.from <= range.to;
};

/** A stored value, if it's a valid picker value. */
export function parseSharedDates(raw: string | null): DateRangeValue | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as DateRangeValue;
    if (!value || !DATE_PRESET_IDS.has(value.preset) || !isRange(value.range)) return null;
    const compare = value.compare;
    if (compare !== null && (!compare || !COMPARE_PRESET_IDS.has(compare.preset) || !isRange(compare.range))) return null;
    return {
      preset: value.preset,
      range: { from: value.range.from, to: value.range.to },
      compare: compare && { preset: compare.preset, range: { from: compare.range.from, to: compare.range.to } },
    };
  } catch {
    return null;
  }
}

let current: DateRangeValue | null | undefined; // undefined = not read yet
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The dates last picked on a report page in this browser tab, if any. */
export function getSharedAdminDates(): DateRangeValue | null {
  if (current === undefined) current = parseSharedDates(storage()?.getItem(STORAGE_KEY) ?? null);
  return current;
}

/** Shares newly picked dates with the other report pages. */
export function setSharedAdminDates(value: DateRangeValue): void {
  current = value;
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the dates are still shared until a reload.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeSharedAdminDates(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forgets the shared dates (tests). */
export function resetSharedAdminDates(): void {
  current = undefined;
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
  listeners.forEach((listener) => listener());
}
