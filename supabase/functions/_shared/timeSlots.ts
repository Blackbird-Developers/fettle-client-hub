// Time slots for booking demand and availability, in Irish time: the day of
// the week (Monday first) and the part of the day, split the way the booking
// wizard's filter splits it (morning before 12, afternoon 12 to 5pm, evening
// from 5pm). A grid is 21 counts: day * 3 + part.
//
// Shared by admin-analytics (Overview › Booking times) and admin-availability
// (open times recorded each morning). No imports, so both can use it.

export type PartOfDay = "morning" | "afternoon" | "evening";
export const PARTS_OF_DAY: readonly PartOfDay[] = ["morning", "afternoon", "evening"];
export const PART_LABELS: Record<PartOfDay, string> = {
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
};
export const PART_HOURS: Record<PartOfDay, string> = {
  morning: "before 12pm",
  afternoon: "12pm to 5pm",
  evening: "from 5pm",
};

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const SLOT_COUNT = WEEKDAYS.length * PARTS_OF_DAY.length;

export type DayType = "weekday" | "weekend";
export const DAY_TYPES: readonly DayType[] = ["weekday", "weekend"];
export const isWeekend = (day: number) => day >= 5;

const TIME_ZONE = "Europe/Dublin";
const slotFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  weekday: "short",
  hour: "2-digit",
  hourCycle: "h23",
});

export function partFromHour(hour: number): PartOfDay {
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

/** Day of the week (0 = Monday) and part of the day of a time, in Dublin. */
export function slotOf(ms: number): { day: number; part: PartOfDay } {
  const parts = Object.fromEntries(slotFormat.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const day = WEEKDAYS.indexOf(parts.weekday as Weekday);
  return { day, part: partFromHour(Number(parts.hour)) };
}

export const slotIndex = (day: number, part: PartOfDay) => day * PARTS_OF_DAY.length + PARTS_OF_DAY.indexOf(part);

export function emptyGrid(): number[] {
  return Array.from({ length: SLOT_COUNT }, () => 0);
}

/** Adds one time to a grid. */
export function addToGrid(grid: number[], ms: number): void {
  const { day, part } = slotOf(ms);
  if (day >= 0) grid[slotIndex(day, part)]!++;
}

/** A grid read back from the database: 21 non-negative whole numbers, else null. */
export function parseGrid(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== SLOT_COUNT) return null;
  return value.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0) ? (value as number[]) : null;
}

export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** Weekday / weekend × part of day, summed from a grid. */
export function dayTypeTotals(grid: number[]): Record<DayType, Record<PartOfDay, number>> {
  const out = {
    weekday: { morning: 0, afternoon: 0, evening: 0 },
    weekend: { morning: 0, afternoon: 0, evening: 0 },
  };
  WEEKDAYS.forEach((_, day) => {
    for (const part of PARTS_OF_DAY) out[isWeekend(day) ? "weekend" : "weekday"][part] += grid[slotIndex(day, part)]!;
  });
  return out;
}

export function dayTypeLabel(type: DayType, part: PartOfDay): string {
  return `${type === "weekday" ? "Weekday" : "Weekend"} ${PART_LABELS[part].toLowerCase()}s`;
}

export type Balance = "short" | "balanced" | "plenty";

/**
 * How open times compare with bookings for a slot: "short" when bookings take
 * a clearly bigger share than open times (minGap points or more, and 1.25
 * times or more), "plenty" the other way round, otherwise "balanced". minGap
 * is 5 points for the 6 weekday / weekend rows and 2 for the 21 day-by-day
 * slots, where each share is smaller.
 */
export function balanceOf(supplyShare: number | null, demandShare: number | null, minGap = 5): Balance | null {
  if (supplyShare === null || demandShare === null) return null;
  const gap = demandShare - supplyShare;
  if (gap >= minGap && demandShare >= supplyShare * 1.25) return "short";
  if (-gap >= minGap && supplyShare >= demandShare * 1.25) return "plenty";
  return "balanced";
}
