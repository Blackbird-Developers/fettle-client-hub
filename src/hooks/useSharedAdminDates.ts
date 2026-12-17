import { useMemo, useSyncExternalStore } from "react";
import {
  type DatePickerLimits,
  fitSharedDates,
  getSharedAdminDates,
  setSharedAdminDates,
  subscribeSharedAdminDates,
} from "@/lib/adminSharedDates";
import type { DatePresetId, DateRangeValue } from "@/lib/datePresets";

/** The report pages' shared dates as last picked (null until picked). */
export function useSharedAdminDatesValue(): DateRangeValue | null {
  return useSyncExternalStore(subscribeSharedAdminDates, getSharedAdminDates, () => null);
}

/**
 * The dates picked on any report page, fitted to this page's picker, and a
 * setter that shares new ones. Null until dates are picked (or when none of
 * them can be shown here), so the page falls back to its own default:
 * `const picked = dates ?? presetValue("last30", today)`.
 */
export function useSharedAdminDates(limits: DatePickerLimits): [DateRangeValue | null, (value: DateRangeValue) => void] {
  const shared = useSharedAdminDatesValue();
  const { today, min, clampPresets, allowCompare } = limits;
  // By value, so a page passing a new presets array each render keeps the same result.
  const presetsKey = limits.presets.join(",");
  const fitted = useMemo(
    () =>
      shared
        ? fitSharedDates(shared, {
            today,
            min,
            clampPresets,
            allowCompare,
            presets: presetsKey.split(",") as DatePresetId[],
          })
        : null,
    [shared, today, min, clampPresets, allowCompare, presetsKey]
  );
  return [fitted, setSharedAdminDates];
}
