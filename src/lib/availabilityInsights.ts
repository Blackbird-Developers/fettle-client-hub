// Helpers for the admin Availability page's "Availability vs bookings" tab.
// The figures come from the admin-availability edge function
// (supabase/functions/admin-availability/logic.ts).

import { addDaysToKey } from '@/lib/booking/time';
import type {
  AvailabilityReport,
  Band,
  DayPoint,
  ServiceFilter,
} from '../../supabase/functions/admin-availability/logic.ts';

export const PERIODS = [30, 60, 90, 180] as const;
export type Period = (typeof PERIODS)[number];

/** The query for the last `days` days up to today (Dublin), for one service. */
export function insightsQuery(days: Period, today: string, service: ServiceFilter): string {
  const from = addDaysToKey(today, -(days - 1));
  return new URLSearchParams({ from, to: today, service }).toString();
}

/** Visits that reached Date & time and saw no open times, 0–100. */
export function noTimesRate(day: Pick<DayPoint, 'noTimes' | 'slotViews'>): number | null {
  return day.slotViews > 0 ? Math.round((day.noTimes / day.slotViews) * 1000) / 10 : null;
}

export function snapshotDays(report: Pick<AvailabilityReport, 'days'>): number {
  return report.days.filter((d) => d.openSlots7 !== null).length;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * One plain sentence comparing the low and high bands, or null when there's
 * nothing to compare (no bands, or no Date & time visits in one of them).
 */
export function bandSummary(bands: Band[] | null): string | null {
  if (!bands) return null;
  const low = bands.find((b) => b.key === 'low');
  const high = bands.find((b) => b.key === 'high');
  if (!low || !high) return null;
  const parts: string[] = [];
  if (low.pickRate !== null && high.pickRate !== null) {
    parts.push(
      `${fmt(low.pickRate)}% of visitors on Date & time picked a time on low-availability days, against ${fmt(high.pickRate)}% on high days`
    );
  }
  parts.push(`bookings averaged ${fmt(low.bookingsPerDay)} a day when availability was low and ${fmt(high.bookingsPerDay)} when it was high`);
  const sentence = parts.join(', and ');
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

/** Days to go from a time, as "today", "tomorrow" or "in N days". */
export function daysAway(iso: string | null, now: number): string {
  if (!iso) return 'None in 2 months';
  const days = Math.max(0, Math.round((Date.parse(iso) - now) / 86_400_000));
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** Time of day where bookings take a bigger share than the open times (10+ points), if any. */
export function scarceParts(
  timeOfDay: AvailabilityReport['timeOfDay']
): AvailabilityReport['timeOfDay'] {
  return timeOfDay.filter(
    (t) => t.supplyShare !== null && t.bookedShare !== null && t.bookedShare - t.supplyShare >= 10
  );
}
