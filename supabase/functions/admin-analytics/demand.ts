// Overview › Booking times: which times people book, by day of the week and
// part of the day (Irish time), from the Acuity copy.
//
// Counts sessions booked in the period (by the date the booking was made) by
// the time they take place. Therapy and assessments only (not free
// consultations), cancelled ones left out. Bookings can only land where there
// was an open time, so this shows demand as met by availability; the
// Availability page sets it against open times.

import {
  type DayType,
  type PartOfDay,
  DAY_TYPES,
  PARTS_OF_DAY,
  WEEKDAYS,
  addToGrid,
  dayTypeTotals,
  emptyGrid,
  isWeekend,
  pct,
  slotIndex,
} from "../_shared/timeSlots.ts";
import { type DateRange, type SessionCategory, type SessionRow, SESSION_CATEGORIES, daysInRange, dublinDate, isDate } from "./logic.ts";

export const DEMAND_MAX_DAYS = 3 * 366;
export type DemandWho = "all" | "clients";

export interface DemandParams {
  range: DateRange;
  category: SessionCategory | "all";
  who: DemandWho;
}

export function parseDemandParams(search: URLSearchParams): DemandParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > DEMAND_MAX_DAYS) return "The date range can be at most three years";
  const category = search.get("category") ?? "all";
  if (category !== "all" && !(SESSION_CATEGORIES as readonly string[]).includes(category)) return "Unknown service";
  const who = search.get("who") ?? "all";
  if (who !== "all" && who !== "clients") return "who must be all or clients";
  return { range, category: category as DemandParams["category"], who };
}

export interface DemandCell {
  day: number;
  part: PartOfDay;
  bookings: number;
  /** Share of all bookings in the period, 0–100. */
  share: number | null;
}

export interface DayTypeDemand {
  type: DayType;
  part: PartOfDay;
  bookings: number;
  share: number | null;
  /** Bookings per calendar day of this type (5 weekdays, 2 weekend days a week). */
  perDay: number;
}

export interface DemandReport {
  range: DateRange;
  total: number;
  /** Booked in the period but with no booking date in Acuity: left out. */
  undated: number;
  cells: DemandCell[];
  dayTypes: DayTypeDemand[];
  byDay: { day: number; bookings: number; share: number | null }[];
  byPart: { part: PartOfDay; bookings: number; share: number | null }[];
  weekendShare: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Sessions that count as bookings for the demand figures. */
export function demandSessions(sessions: SessionRow[], category: DemandParams["category"], who: DemandWho): SessionRow[] {
  return sessions.filter(
    (s) =>
      !s.canceled &&
      (s.kind === "therapy" || s.kind === "assessment") &&
      (category === "all" || s.category === category) &&
      (who === "all" || s.bookedByClient === true)
  );
}

/** Weekdays and weekend days in a range. */
export function dayTypeCounts(range: DateRange): Record<DayType, number> {
  const out = { weekday: 0, weekend: 0 };
  const start = Date.parse(`${range.from}T12:00:00Z`);
  const n = daysInRange(range);
  for (let i = 0; i < n; i++) {
    const utcDay = new Date(start + i * 86_400_000).getUTCDay(); // 0 = Sunday
    out[utcDay === 0 || utcDay === 6 ? "weekend" : "weekday"]++;
  }
  return out;
}

export function demandReport(sessions: SessionRow[], params: DemandParams): DemandReport {
  const { range } = params;
  const inRange = (ms: number) => {
    const day = dublinDate(ms);
    return day >= range.from && day <= range.to;
  };
  const grid = emptyGrid();
  let undated = 0;
  for (const s of demandSessions(sessions, params.category, params.who)) {
    if (s.createdAt === null) {
      if (inRange(s.at)) undated++;
      continue;
    }
    if (!inRange(s.createdAt)) continue;
    addToGrid(grid, s.at);
  }
  return demandFromGrid(grid, range, undated);
}

export function demandFromGrid(grid: number[], range: DateRange, undated = 0): DemandReport {
  const total = grid.reduce((a, b) => a + b, 0);
  const cells: DemandCell[] = [];
  WEEKDAYS.forEach((_, day) => {
    for (const part of PARTS_OF_DAY) {
      const bookings = grid[slotIndex(day, part)]!;
      cells.push({ day, part, bookings, share: pct(bookings, total) });
    }
  });
  const totals = dayTypeTotals(grid);
  const days = dayTypeCounts(range);
  const dayTypes: DayTypeDemand[] = DAY_TYPES.flatMap((type) =>
    PARTS_OF_DAY.map((part) => ({
      type,
      part,
      bookings: totals[type][part],
      share: pct(totals[type][part], total),
      perDay: days[type] > 0 ? round1(totals[type][part] / days[type]) : 0,
    }))
  );
  const byDay = WEEKDAYS.map((_, day) => {
    const bookings = PARTS_OF_DAY.reduce((sum, part) => sum + grid[slotIndex(day, part)]!, 0);
    return { day, bookings, share: pct(bookings, total) };
  });
  const byPart = PARTS_OF_DAY.map((part) => {
    const bookings = WEEKDAYS.reduce((sum, _, day) => sum + grid[slotIndex(day, part)]!, 0);
    return { part, bookings, share: pct(bookings, total) };
  });
  const weekend = byDay.filter((d) => isWeekend(d.day)).reduce((sum, d) => sum + d.bookings, 0);
  return { range, total, undated, cells, dayTypes, byDay, byPart, weekendShare: pct(weekend, total) };
}
