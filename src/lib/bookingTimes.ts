// Helpers for Overview › Booking times (admin-analytics?action=demand) and the
// Availability page's open-times-vs-bookings comparison.

import type { DateRange, SessionCategory } from '../../supabase/functions/admin-analytics/logic.ts';
import type { DemandCell, DemandReport, DemandWho } from '../../supabase/functions/admin-analytics/demand.ts';
import { PART_LABELS, WEEKDAYS, type PartOfDay } from '../../supabase/functions/_shared/timeSlots.ts';

export interface DemandResponse {
  generatedAt: string;
  params: { range: DateRange; category: SessionCategory | 'all'; who: DemandWho };
  demand: DemandReport;
}

export function demandQuery(range: DateRange, category: SessionCategory | 'all', who: DemandWho): string {
  return new URLSearchParams({ action: 'demand', from: range.from, to: range.to, category, who }).toString();
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const dayName = (day: number) => DAY_NAMES[day] ?? WEEKDAYS[day] ?? '';

/** "Tuesday evenings". */
export function slotName(day: number, part: PartOfDay): string {
  return `${dayName(day)} ${PART_LABELS[part].toLowerCase()}s`;
}

/** The most-booked slots, busiest first (ties keep week order). */
export function topSlots(cells: DemandCell[], n = 3): DemandCell[] {
  return [...cells].filter((c) => c.bookings > 0).sort((a, b) => b.bookings - a.bookings).slice(0, n);
}

/** Heat for a cell: 0 for none, up to 1 for the busiest cell. */
export function heat(value: number, max: number): number {
  return max > 0 ? value / max : 0;
}

export { type Balance, balanceOf } from '../../supabase/functions/_shared/timeSlots.ts';
