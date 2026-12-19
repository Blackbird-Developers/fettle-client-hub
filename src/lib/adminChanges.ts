// Admin > Changes: wording and chart rows for the change log page. The
// figures and readouts themselves come from
// supabase/functions/admin-changes/readout.ts, shared with the edge function.

import {
  type DailySeries,
  type MetricDef,
  type MetricId,
  type Readout,
  type SiteChange,
  type WindowFigures,
  WINDOW_DAYS,
  metricDef,
  shiftDate,
  valueOn,
} from "../../supabase/functions/admin-changes/readout.ts";

const DAY_FORMAT = new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const SHORT_FORMAT = new Intl.DateTimeFormat("en-IE", { day: "numeric", month: "short", timeZone: "UTC" });

/** "16 Dec 2026". */
export const formatDay = (date: string) => DAY_FORMAT.format(new Date(`${date}T00:00:00Z`));
/** "16 Dec". */
export const formatShortDay = (date: string) => SHORT_FORMAT.format(new Date(`${date}T00:00:00Z`));

const euro0 = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

/** One number as the metric shows it: per day for counts and euros, a share for rates. */
export function formatValue(def: MetricDef, value: number): string {
  if (def.kind === "rate") return `${(value * 100).toFixed(1)}%`;
  if (def.kind === "money") return `${euro0.format(value)} a day`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} a day`;
}

/** A window's figure with what it's built from: "4.3 a day (60 in 14 days)", "12.0% (6 of 50)". */
export function formatWindow(def: MetricDef, w: WindowFigures): string {
  const days = w.days === 1 ? "1 day" : `${w.days} days`;
  if (def.kind === "rate") return `${formatValue(def, w.value)} (${w.total} of ${w.base ?? 0})`;
  if (def.kind === "money") return `${formatValue(def, w.value)} (${euro0.format(w.total)} in ${days})`;
  return `${formatValue(def, w.value)} (${Math.round(w.total)} in ${days})`;
}

/** "+27%", "-3.4 points"; null when there is nothing to compare. */
export function formatChange(r: Readout): string | null {
  const def = metricDef(r.metric);
  if (def.kind === "rate") {
    if (r.pointsChange === null) return null;
    const p = Math.round(r.pointsChange * 10) / 10;
    return `${p > 0 ? "+" : ""}${p.toFixed(1)} points`;
  }
  if (r.change === null) return null;
  const pct = Math.round(r.change * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

export function formatRelative(change: number | null): string | null {
  if (change === null) return null;
  const pct = Math.round(change * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

export const VERDICT_LABELS = {
  up: "Went up",
  down: "Went down",
  no_clear_change: "No clear change",
  no_data: "No figures to compare",
} as const;

/** "Went up", "Too early: 3 of 14 days", … */
export function verdictLabel(r: Readout): string {
  if (r.verdict === "too_early") return `Too early: ${r.daysAfter} of ${WINDOW_DAYS} days`;
  return VERDICT_LABELS[r.verdict];
}

/** Why a figure has no readout, for its tooltip. */
export function verdictHelp(r: Readout): string {
  switch (r.verdict) {
    case "up":
    case "down":
      return "Bigger than this figure's normal day-to-day ups and downs. It doesn't show the change caused it.";
    case "no_clear_change":
      return "Within this figure's normal day-to-day ups and downs, so it can't be told apart from chance.";
    case "too_early":
      return `It's judged once the ${WINDOW_DAYS} days after the change are over. Until then the figures are so far.`;
    case "no_data":
      return `This figure wasn't recorded for all of the ${WINDOW_DAYS} days before the change.`;
  }
}

// ---------------------------------------------------------------------------
// Chart
// ---------------------------------------------------------------------------

export interface TrendRow {
  date: string;
  label: string;
  /** The day's value (counts and euros) or share (rates); null with no figures. */
  value: number | null;
  /** 7-day average (or the share over 7 days) ending that day. */
  average: number | null;
}

/** The last `days` days of a figure up to the series' end, with a 7-day average. */
export function trendRows(series: DailySeries, metric: MetricId, days: number): TrendRow[] {
  const def = metricDef(metric);
  const day = (date: string): { part: number; whole: number } | null => {
    if (def.kind === "rate") {
      const part = valueOn(series, def.num, date);
      const whole = valueOn(series, def.den, date);
      return part === null || whole === null ? null : { part, whole };
    }
    const v = valueOn(series, def.id, date);
    return v === null ? null : { part: v, whole: 1 };
  };
  const rows: TrendRow[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = shiftDate(series.to, -i);
    const today = day(date);
    const week = Array.from({ length: 7 }, (_, k) => day(shiftDate(date, -k)));
    const full = week.every((w) => w !== null);
    const part = full ? week.reduce((a, w) => a + w!.part, 0) : 0;
    const whole = full ? week.reduce((a, w) => a + w!.whole, 0) : 0;
    rows.push({
      date,
      label: formatShortDay(date),
      value: today === null ? null : def.kind === "rate" ? (today.whole > 0 ? today.part / today.whole : null) : today.part,
      average: !full ? null : def.kind === "rate" ? (whole > 0 ? part / whole : null) : part / 7,
    });
  }
  return rows;
}

/** Changes on each date, for the chart's markers. */
export function changesByDate(changes: SiteChange[], from: string, to: string): Map<string, SiteChange[]> {
  const map = new Map<string, SiteChange[]>();
  for (const c of changes) {
    if (c.changedOn < from || c.changedOn > to) continue;
    const list = map.get(c.changedOn);
    if (list) list.push(c);
    else map.set(c.changedOn, [c]);
  }
  return map;
}

/** Axis label for a figure. */
export function axisValue(def: MetricDef, v: number): string {
  if (def.kind === "rate") return `${Math.round(v * 100)}%`;
  if (def.kind === "money") return v >= 1000 ? `€${Math.round(v / 100) / 10}k` : `€${Math.round(v)}`;
  return String(Math.round(v * 10) / 10);
}

/** A number for the chart's tooltip. */
export function tooltipValue(def: MetricDef, v: number): string {
  if (def.kind === "rate") return `${(v * 100).toFixed(1)}%`;
  if (def.kind === "money") return euro0.format(v);
  return String(Math.round(v * 10) / 10);
}
