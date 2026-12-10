import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Label } from "@/components/ui/label";
import { type DateRangeValue, DateRangePicker } from "@/components/admin/DateRangePicker";
import {
  type BoardSettings,
  OVERVIEW_PRESETS,
  boardSettingsToSearch,
  formatRange,
  readBoardSettings,
  todayInDublin,
} from "@/lib/adminAnalytics";
import { TRACKING_START } from "../../../../supabase/functions/admin-analytics/logic.ts";
import { ChurnBoard } from "./ChurnBoard";
import { CohortsBoard } from "./CohortsBoard";
import { LtvBoard } from "./LtvBoard";

/** Comparisons can reach back before TRACKING_START: the copy holds every appointment. */
const COMPARE_MIN = "2010-01-01";
const DATE_KEYS = ["range", "from", "to", "compare", "cfrom", "cto"];

/** The Churn section's pages: the churn rate (with its own dates), cohorts and lifetime value. */
export function ChurnSection({ page }: { page: "overview" | "cohorts" | "ltv" }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = todayInDublin();
  const settings = useMemo(() => readBoardSettings(searchParams, today), [searchParams, today]);

  if (page === "cohorts") return <CohortsBoard />;
  if (page === "ltv") return <LtvBoard />;

  const update = (patch: Partial<BoardSettings>) => {
    const next = boardSettingsToSearch({ ...settings, ...patch });
    const search = new URLSearchParams(searchParams);
    DATE_KEYS.forEach((key) => search.delete(key));
    DATE_KEYS.forEach((key) => next.has(key) && search.set(key, next.get(key)!));
    setSearchParams(search, { replace: true });
  };
  const pickerValue: DateRangeValue = { preset: settings.preset, range: settings.range, compare: settings.compare };

  return (
    <section className="space-y-4" aria-label="Churn rate">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-foreground">{formatRange(settings.range)}</p>
        <div className="space-y-1">
          <Label htmlFor="churn-dates" className="text-xs">
            Dates
          </Label>
          <DateRangePicker
            id="churn-dates"
            value={pickerValue}
            onChange={(value) => update({ preset: value.preset, range: value.range, compare: value.compare })}
            today={today}
            min={TRACKING_START}
            compareMin={COMPARE_MIN}
            presets={OVERVIEW_PRESETS}
            clampPresets
          />
        </div>
      </div>
      <ChurnBoard range={settings.range} compare={settings.compare} />
    </section>
  );
}
