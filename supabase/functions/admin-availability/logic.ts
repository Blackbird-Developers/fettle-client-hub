// Pure logic for admin-availability: how much therapist availability there
// was, and how booking went alongside it. No Deno or network imports, so it
// runs under Vitest (logic.test.ts) and its types are shared with the page.
//
// Acuity only knows availability NOW, so a scheduled job records a snapshot
// every morning: per bookable therapist and service, the open times in the
// next 7 and 14 days, by time of day, and the first open time. History
// therefore starts with the first snapshot. The demand side needs no new
// tracking:
//   - the booking funnel (booking_funnel_events via admin_funnel_sessions):
//     visitors who reached Date & time, picked a time, saw "no open times",
//     opened "Can't find a time that suits?", and booked;
//   - the Acuity appointments copy (admin_analytics_sessions): bookings made
//     each day (including phone and staff bookings), and sessions already
//     booked in the week ahead, for the fill rate.

import {
  type PublicTypeIds,
  type TherapistRow,
  calendarIdOf,
  consultationsOffered,
  isBookable,
  isPsychologist,
  offersService,
  sessionTypeId,
} from "../_shared/therapists.ts";
import { normaliseName } from "../_shared/nameLists.ts";
import {
  type Balance,
  type DayType,
  type PartOfDay,
  DAY_TYPES,
  PARTS_OF_DAY,
  WEEKDAYS,
  addToGrid,
  balanceOf,
  dayTypeTotals,
  emptyGrid,
  parseGrid,
  partFromHour,
  slotIndex,
} from "../_shared/timeSlots.ts";
import { addDays } from "../admin-customer-insights/logic.ts";
import { type DateRange, type SessionRow, daysInRange, dublinDate, isDate } from "../admin-analytics/logic.ts";
import { type FunnelSession, furthestStage, sessionService } from "../admin-analytics/funnel.ts";

export const SERVICES = ["individual", "couples", "youth", "psychologist"] as const;
export type Service = (typeof SERVICES)[number];
export type ServiceFilter = Service | "all";

export const SERVICE_LABELS: Record<Service, string> = {
  individual: "Individual",
  couples: "Couples",
  youth: "Youth",
  psychologist: "Psychologist consultation",
};

/** Look-ahead windows, in days. */
export const NEAR_DAYS = 7;
export const FAR_DAYS = 14;
/** How far ahead the first open time is looked for. */
export const FIRST_SLOT_SEARCH_DAYS = 62;
/** Same rules as the booking wizard (src/lib/booking/time.ts). */
export const MIN_NOTICE_MINUTES = 30;
export const PSYCHOLOGIST_LEAD_DAYS = 3;

/** Snapshots are kept this long. */
export const RETENTION_DAYS = 400;
/** Bands need at least this many days with a snapshot. */
export const MIN_BAND_DAYS = 9;
/** Therapist flags. */
export const SPARE_SLOTS = 10;
export const SHORT_NO_TIMES = 3;
export const MAX_RANGE_DAYS = 366;

export type { PartOfDay };
export { PARTS_OF_DAY };

const TIME_ZONE = "Europe/Dublin";
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Sources: what the snapshot checks
// ---------------------------------------------------------------------------

export interface SlotSource {
  therapistId: string;
  therapist: string;
  service: Service;
  typeId: string;
  calendarId: number | null;
}

/** Every bookable therapist × service, as the booking wizard offers them. */
export function availabilitySources(rows: TherapistRow[], publicTypeIds: PublicTypeIds): SlotSource[] {
  const out: SlotSource[] = [];
  for (const row of rows) {
    if (!isBookable(row)) continue;
    const base = { therapistId: String(row.id), therapist: row.name.trim(), calendarId: calendarIdOf(row) };
    if (isPsychologist(row)) {
      const typeId = consultationsOffered(row, publicTypeIds)[0]?.typeId;
      if (typeId) out.push({ ...base, service: "psychologist", typeId });
      continue;
    }
    for (const service of ["individual", "couples", "youth"] as const) {
      const typeId = sessionTypeId(row, service);
      if (typeId && offersService(row, service, publicTypeIds)) out.push({ ...base, service, typeId });
    }
  }
  return out.sort((a, b) => a.therapist.localeCompare(b.therapist) || a.service.localeCompare(b.service));
}

export function isSlotSource(value: unknown): value is SlotSource {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.therapistId === "string" &&
    typeof v.therapist === "string" &&
    typeof v.typeId === "string" &&
    (v.calendarId === null || typeof v.calendarId === "number") &&
    (SERVICES as readonly string[]).includes(String(v.service))
  );
}

// ---------------------------------------------------------------------------
// One snapshot row
// ---------------------------------------------------------------------------

const hourFormat = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" });
const weekdayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short" });

/** Same split as the wizard's filter: before 12, 12–5pm, from 5pm (Dublin). */
export function partOfDay(ms: number): PartOfDay {
  return partFromHour(Number(hourFormat.format(new Date(ms))));
}

export interface SnapshotRow {
  taken_at: string;
  /** Dublin date of the snapshot. */
  taken_on: string;
  therapist_id: string;
  therapist: string;
  service: Service;
  calendar_id: number | null;
  slots_7d: number;
  slots_14d: number;
  days_open_14d: number;
  morning_14d: number;
  afternoon_14d: number;
  evening_14d: number;
  /** Open times in the 14 days by day of the week × part of day (_shared/timeSlots.ts); null on rows from before it was recorded. */
  slots_by_time_14d: number[] | null;
  first_slot_at: string | null;
  /** Set when Acuity couldn't be read; the counts are then 0 and not used. */
  error: string | null;
}

/** Counts a source's open times (ISO strings, any order) into a snapshot row. */
export function summariseSlots(source: SlotSource, times: string[], takenAt: number, error: string | null = null): SnapshotRow {
  const today = dublinDate(takenAt);
  const earliest = takenAt + MIN_NOTICE_MINUTES * 60_000;
  const firstDay = source.service === "psychologist" ? addDays(today, PSYCHOLOGIST_LEAD_DAYS) : today;
  const nearEnd = addDays(today, NEAR_DAYS);
  const farEnd = addDays(today, FAR_DAYS);

  const open = [...new Set(times)]
    .map((t) => Date.parse(t))
    .filter((ms) => !Number.isNaN(ms) && ms >= earliest)
    .filter((ms) => {
      const day = dublinDate(ms);
      if (day < firstDay) return false;
      if (source.service !== "psychologist") return true;
      const wd = weekdayFormat.format(new Date(ms));
      return wd !== "Sat" && wd !== "Sun";
    })
    .sort((a, b) => a - b);

  const within = (end: string) => open.filter((ms) => dublinDate(ms) < end);
  const far = within(farEnd);
  const parts = { morning: 0, afternoon: 0, evening: 0 };
  for (const ms of far) parts[partOfDay(ms)]++;
  const grid = emptyGrid();
  for (const ms of far) addToGrid(grid, ms);

  return {
    taken_at: new Date(takenAt).toISOString(),
    taken_on: today,
    therapist_id: source.therapistId,
    therapist: source.therapist,
    service: source.service,
    calendar_id: source.calendarId,
    slots_7d: within(nearEnd).length,
    slots_14d: far.length,
    days_open_14d: new Set(far.map(dublinDate)).size,
    morning_14d: parts.morning,
    afternoon_14d: parts.afternoon,
    evening_14d: parts.evening,
    slots_by_time_14d: grid,
    first_slot_at: open[0] !== undefined ? new Date(open[0]).toISOString() : null,
    error,
  };
}

/**
 * Which days' times to fetch: every listed day up to FAR_DAYS ahead, plus the
 * first listed day after that (for "first open time"), in date order.
 */
export function datesToFetch(listed: string[], today: string): string[] {
  const days = [...new Set(listed)].filter((d) => d >= today).sort();
  const farEnd = addDays(today, FAR_DAYS);
  const near = days.filter((d) => d < farEnd);
  const later = days.find((d) => d >= farEnd);
  return later ? [...near, later] : near;
}

/**
 * Months are asked for in order; once a day beyond the two weeks is listed,
 * every day inside them is known and so is the first open time.
 */
export function searchDone(listed: string[], today: string): boolean {
  const farEnd = addDays(today, FAR_DAYS);
  return listed.some((d) => d >= farEnd);
}

/** "yyyy-MM" months to ask Acuity for, covering FIRST_SLOT_SEARCH_DAYS. */
export function monthsToSearch(today: string): string[] {
  const months = new Set<string>();
  for (let d = today; d <= addDays(today, FIRST_SLOT_SEARCH_DAYS); d = addDays(d, 7)) months.add(d.slice(0, 7));
  months.add(addDays(today, FIRST_SLOT_SEARCH_DAYS).slice(0, 7));
  return [...months].sort();
}

/** Reads snapshot rows back from the database, skipping malformed ones. */
export function parseSnapshotRows(raw: unknown): SnapshotRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is SnapshotRow => {
      if (typeof r !== "object" || r === null) return false;
      const v = r as Record<string, unknown>;
      return (
        typeof v.taken_on === "string" &&
        typeof v.therapist_id === "string" &&
        typeof v.slots_7d === "number" &&
        (SERVICES as readonly string[]).includes(String(v.service))
      );
    })
    .map((r) => ({ ...r, slots_by_time_14d: parseGrid(r.slots_by_time_14d) }));
}

// ---------------------------------------------------------------------------
// Report params
// ---------------------------------------------------------------------------

export interface AvailabilityParams {
  range: DateRange;
  service: ServiceFilter;
}

export function parseAvailabilityParams(search: URLSearchParams): AvailabilityParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates (YYYY-MM-DD), from before to";
  if (daysInRange({ from, to }) > MAX_RANGE_DAYS) return `The range can be at most ${MAX_RANGE_DAYS} days`;
  const service = search.get("service") ?? "all";
  if (service !== "all" && !(SERVICES as readonly string[]).includes(service)) return "Unknown service";
  return { range: { from, to }, service: service as ServiceFilter };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export interface DayPoint {
  date: string;
  /** Null on days without a snapshot. */
  openSlots7: number | null;
  therapistsWithSlots7: number | null;
  therapists: number | null;
  /** Sessions already booked for the next 7 days when the snapshot was taken. */
  bookedNext7: number | null;
  /** bookedNext7 ÷ (bookedNext7 + openSlots7), 0–100. */
  fillRate: number | null;
  /** Funnel: visits that reached Date & time, picked a time, saw no times, asked for help, booked. */
  slotViews: number;
  timePicked: number;
  noTimes: number;
  timeHelp: number;
  funnelBooked: number;
  /** Visits that reached Date & time and picked a time, 0–100. */
  pickRate: number | null;
  /** Sessions booked that day in Acuity, by any route. */
  bookingsMade: number;
}

export type BandKey = "low" | "normal" | "high";

export interface Band {
  key: BandKey;
  days: number;
  minSlots: number;
  maxSlots: number;
  avgSlots: number;
  avgFillRate: number | null;
  slotViews: number;
  pickRate: number | null;
  noTimesRate: number | null;
  helpRate: number | null;
  bookingsPerDay: number;
  funnelBookedPerDay: number;
}

export interface TherapistAvailability {
  therapistId: string;
  therapist: string;
  services: Service[];
  slots7: number | null;
  slots14: number | null;
  firstSlotAt: string | null;
  /** Snapshot days in the range with nothing open in the next 7 days. */
  daysFullyBooked: number;
  snapshotDays: number;
  avgSlots7: number | null;
  /** Funnel visits that reached Date & time with this therapist, and saw no times. */
  slotViews: number;
  noTimes: number;
  pickRate: number | null;
  bookingsMade: number;
  flag: "short" | "spare" | null;
}

export interface AvailabilityReport {
  range: DateRange;
  service: ServiceFilter;
  /** First snapshot date, or null when none has been taken yet. */
  trackingSince: string | null;
  latest: {
    takenAt: string;
    openSlots7: number;
    openSlots14: number;
    therapists: number;
    therapistsWithSlots7: number;
    fullyBooked14: number;
    medianDaysToFirst: number | null;
    failed: number;
  } | null;
  days: DayPoint[];
  /** Low / normal / high thirds of the snapshot days by open times; null with too few days. */
  bands: Band[] | null;
  /** Open times against bookings, by day of the week and part of the day; null until a snapshot has recorded them. */
  slots: SlotComparison | null;
  therapists: TherapistAvailability[];
}

export interface SlotBalance {
  part: PartOfDay;
  /** Open times summed over the snapshots used. */
  supply: number;
  supplyShare: number | null;
  /** Sessions booked in the range for this slot. */
  demand: number;
  demandShare: number | null;
  balance: Balance | null;
}

export interface SlotComparison {
  /** Snapshot days whose open times are summed (the range's, else the latest). */
  snapshotDays: number;
  fromLatestOnly: boolean;
  supplyTotal: number;
  demandTotal: number;
  /** 21 cells, Monday morning first. */
  cells: (SlotBalance & { day: number })[];
  /** Weekday / weekend × part of day. */
  dayTypes: (SlotBalance & { type: DayType })[];
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * A therapist's supply on one snapshot. For "all services" a therapist counts
 * once, with their best-supplied service: services share one calendar, so
 * adding them would count the same hour two or three times.
 */
interface TherapistDay {
  therapistId: string;
  therapist: string;
  calendarId: number | null;
  services: Service[];
  rows: SnapshotRow[];
  best: SnapshotRow;
}

function therapistDays(rows: SnapshotRow[]): Map<string, TherapistDay> {
  const out = new Map<string, TherapistDay>();
  for (const row of rows) {
    if (row.error) continue;
    const t = out.get(row.therapist_id);
    if (!t) {
      out.set(row.therapist_id, {
        therapistId: row.therapist_id,
        therapist: row.therapist,
        calendarId: row.calendar_id,
        services: [row.service],
        rows: [row],
        best: row,
      });
      continue;
    }
    t.rows.push(row);
    if (!t.services.includes(row.service)) t.services.push(row.service);
    if (row.slots_14d > t.best.slots_14d || (row.slots_14d === t.best.slots_14d && row.slots_7d > t.best.slots_7d)) t.best = row;
  }
  return out;
}

function picked(s: FunnelSession): boolean {
  if (s.markers.includes("booking_time_selected")) return true;
  const stage = furthestStage(s.markers);
  return stage !== null && stage !== "opened" && stage !== "started" && stage !== "slot";
}

function reachedSlot(s: FunnelSession): boolean {
  const stage = furthestStage(s.markers);
  return (stage !== null && stage !== "opened" && stage !== "started") || s.markers.includes("booking_no_availability");
}

const SERVICE_CATEGORY: Record<Service, string> = {
  individual: "individual",
  couples: "couples",
  youth: "youth",
  psychologist: "assessment",
};

export function availabilityReport(
  snapshots: SnapshotRow[],
  funnel: FunnelSession[],
  sessions: SessionRow[],
  params: AvailabilityParams
): AvailabilityReport {
  const { range, service } = params;
  const wanted = (s: Service) => service === "all" || s === service;
  const rows = snapshots.filter((r) => wanted(r.service));
  const trackingSince = rows.length ? rows.reduce((min, r) => (r.taken_on < min ? r.taken_on : min), rows[0]!.taken_on) : null;

  // One snapshot per day: the latest taken that day.
  const byDay = new Map<string, SnapshotRow[]>();
  for (const row of rows) {
    const list = byDay.get(row.taken_on) ?? [];
    list.push(row);
    byDay.set(row.taken_on, list);
  }
  for (const [day, list] of byDay) {
    const last = list.reduce((max, r) => (r.taken_at > max ? r.taken_at : max), list[0]!.taken_at);
    byDay.set(day, list.filter((r) => r.taken_at === last));
  }

  // Calendars in this view, to tie Acuity sessions to the supply shown.
  const calendars = new Set<number>();
  for (const row of rows) if (row.calendar_id !== null) calendars.add(row.calendar_id);
  const categories = new Set(service === "all" ? Object.values(SERVICE_CATEGORY) : [SERVICE_CATEGORY[service]]);
  const relevant = sessions.filter(
    (s) =>
      !s.canceled &&
      (s.kind === "therapy" || s.kind === "assessment") &&
      s.category !== null &&
      categories.has(s.category) &&
      (calendars.size === 0 || (s.calendarId !== null && calendars.has(s.calendarId)))
  );

  const funnelIn = funnel.filter((s) => {
    if (service === "all") return true;
    return sessionService(s) === service;
  });

  // Days
  const days: DayPoint[] = [];
  const funnelByDay = new Map<string, FunnelSession[]>();
  for (const s of funnelIn) {
    const day = dublinDate(s.startedAt);
    funnelByDay.set(day, [...(funnelByDay.get(day) ?? []), s]);
  }
  const madeByDay = new Map<string, number>();
  for (const s of relevant) {
    if (s.createdAt === null) continue;
    const day = dublinDate(s.createdAt);
    madeByDay.set(day, (madeByDay.get(day) ?? 0) + 1);
  }

  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    const snap = byDay.get(date) ?? null;
    let openSlots7: number | null = null;
    let withSlots: number | null = null;
    let therapists: number | null = null;
    let bookedNext7: number | null = null;
    if (snap) {
      const per = therapistDays(snap);
      therapists = per.size;
      openSlots7 = [...per.values()].reduce((sum, t) => sum + t.best.slots_7d, 0);
      withSlots = [...per.values()].filter((t) => t.best.slots_7d > 0).length;
      const takenAt = Date.parse(snap[0]!.taken_at);
      // Same window as slots_7d: from the snapshot to the end of day 7 (Dublin).
      const endDay = addDays(date, NEAR_DAYS);
      bookedNext7 = relevant.filter(
        (s) => s.at >= takenAt && dublinDate(s.at) < endDay && (s.createdAt === null || s.createdAt <= takenAt)
      ).length;
    }
    const visits = funnelByDay.get(date) ?? [];
    const slotVisits = visits.filter(reachedSlot);
    days.push({
      date,
      openSlots7,
      therapistsWithSlots7: withSlots,
      therapists,
      bookedNext7,
      fillRate: openSlots7 !== null && bookedNext7 !== null ? pct(bookedNext7, bookedNext7 + openSlots7) : null,
      slotViews: slotVisits.length,
      timePicked: slotVisits.filter(picked).length,
      noTimes: slotVisits.filter((s) => s.markers.includes("booking_no_availability")).length,
      timeHelp: slotVisits.filter((s) => s.markers.includes("booking_time_help_opened")).length,
      funnelBooked: visits.filter((s) => furthestStage(s.markers) === "booked").length,
      pickRate: pct(slotVisits.filter(picked).length, slotVisits.length),
      bookingsMade: madeByDay.get(date) ?? 0,
    });
  }

  // Bands: thirds of the snapshot days by open times.
  const measured = days.filter((d) => d.openSlots7 !== null);
  let bands: Band[] | null = null;
  if (measured.length >= MIN_BAND_DAYS) {
    const sorted = [...measured].sort((a, b) => a.openSlots7! - b.openSlots7! || a.date.localeCompare(b.date));
    const cut1 = Math.round(sorted.length / 3);
    const cut2 = Math.round((sorted.length * 2) / 3);
    const groups: [BandKey, DayPoint[]][] = [
      ["low", sorted.slice(0, cut1)],
      ["normal", sorted.slice(cut1, cut2)],
      ["high", sorted.slice(cut2)],
    ];
    bands = groups.map(([key, group]) => {
      const views = group.reduce((n, d) => n + d.slotViews, 0);
      const fills = group.map((d) => d.fillRate).filter((f): f is number => f !== null);
      return {
        key,
        days: group.length,
        minSlots: group[0]!.openSlots7!,
        maxSlots: group[group.length - 1]!.openSlots7!,
        avgSlots: round1(mean(group.map((d) => d.openSlots7!))!),
        avgFillRate: fills.length ? round1(mean(fills)!) : null,
        slotViews: views,
        pickRate: pct(group.reduce((n, d) => n + d.timePicked, 0), views),
        noTimesRate: pct(group.reduce((n, d) => n + d.noTimes, 0), views),
        helpRate: pct(group.reduce((n, d) => n + d.timeHelp, 0), views),
        bookingsPerDay: round1(group.reduce((n, d) => n + d.bookingsMade, 0) / group.length),
        funnelBookedPerDay: round1(group.reduce((n, d) => n + d.funnelBooked, 0) / group.length),
      };
    });
  }

  // Latest snapshot (overall, not just within the range).
  const lastDay = [...byDay.keys()].sort().pop() ?? null;
  const latestRows = lastDay ? byDay.get(lastDay)! : [];
  const latestPer = therapistDays(latestRows);
  const latestTakenAt = latestRows[0]?.taken_at ?? null;
  const latest = latestTakenAt
    ? {
        takenAt: latestTakenAt,
        openSlots7: [...latestPer.values()].reduce((n, t) => n + t.best.slots_7d, 0),
        openSlots14: [...latestPer.values()].reduce((n, t) => n + t.best.slots_14d, 0),
        therapists: latestPer.size,
        therapistsWithSlots7: [...latestPer.values()].filter((t) => t.best.slots_7d > 0).length,
        fullyBooked14: [...latestPer.values()].filter((t) => t.best.slots_14d === 0).length,
        medianDaysToFirst: (() => {
          const takenMs = Date.parse(latestTakenAt);
          const firsts = [...latestPer.values()]
            .map((t) => t.rows.map((r) => r.first_slot_at).filter((f): f is string => f !== null).sort()[0])
            .filter((f): f is string => Boolean(f))
            .map((f) => (Date.parse(f) - takenMs) / DAY_MS);
          const m = median(firsts);
          return m === null ? null : round1(m);
        })(),
        failed: latestRows.filter((r) => r.error).length,
      }
    : null;

  const fromMs = Date.parse(`${range.from}T00:00:00Z`);
  const toMs = Date.parse(`${addDays(range.to, 1)}T00:00:00Z`);

  // Therapists
  const inRange = [...byDay.entries()].filter(([day]) => day >= range.from && day <= range.to);
  const perTherapist = new Map<string, { days: TherapistDay[] }>();
  for (const [, list] of inRange) {
    for (const t of therapistDays(list).values()) {
      const entry = perTherapist.get(t.therapistId) ?? { days: [] };
      entry.days.push(t);
      perTherapist.set(t.therapistId, entry);
    }
  }
  for (const t of latestPer.values()) if (!perTherapist.has(t.therapistId)) perTherapist.set(t.therapistId, { days: [] });

  const funnelByName = new Map<string, FunnelSession[]>();
  for (const s of funnelIn) {
    if (!s.therapist || !reachedSlot(s)) continue;
    const s0 = s.startedAt;
    if (s0 < fromMs || s0 >= toMs) continue;
    const key = normaliseName(s.therapist);
    funnelByName.set(key, [...(funnelByName.get(key) ?? []), s]);
  }

  const therapistsOut: TherapistAvailability[] = [...perTherapist.entries()].map(([id, { days: tDays }]) => {
    const now = latestPer.get(id);
    const sample = now ?? tDays[tDays.length - 1]!;
    const visits = funnelByName.get(normaliseName(sample.therapist)) ?? [];
    const noTimes = visits.filter((s) => s.markers.includes("booking_no_availability")).length;
    const made = relevant.filter(
      (s) => s.calendarId !== null && s.calendarId === sample.calendarId && s.createdAt !== null && s.createdAt >= fromMs && s.createdAt < toMs
    ).length;
    const slots7 = now ? now.best.slots_7d : null;
    const firsts = now ? now.rows.map((r) => r.first_slot_at).filter((f): f is string => f !== null).sort() : [];
    const flag: TherapistAvailability["flag"] =
      (now && now.best.slots_14d === 0) || noTimes >= SHORT_NO_TIMES
        ? "short"
        : slots7 !== null && slots7 >= SPARE_SLOTS
          ? "spare"
          : null;
    return {
      therapistId: id,
      therapist: sample.therapist,
      services: sample.services,
      slots7,
      slots14: now ? now.best.slots_14d : null,
      firstSlotAt: firsts[0] ?? null,
      daysFullyBooked: tDays.filter((d) => d.best.slots_7d === 0).length,
      snapshotDays: tDays.length,
      avgSlots7: tDays.length ? round1(mean(tDays.map((d) => d.best.slots_7d))!) : null,
      slotViews: visits.length,
      noTimes,
      pickRate: pct(visits.filter(picked).length, visits.length),
      bookingsMade: made,
      flag,
    };
  });
  // Short of times first, then by demand.
  const flagOrder = { short: 0, spare: 2 } as const;
  therapistsOut.sort(
    (a, b) =>
      (a.flag ? flagOrder[a.flag] : 1) - (b.flag ? flagOrder[b.flag] : 1) ||
      b.slotViews - a.slotViews ||
      a.therapist.localeCompare(b.therapist)
  );

  const slots = slotComparison(inRange.map(([, list]) => list), latestRows, relevant, range);

  return { range, service, trackingSince, latest, days, bands, slots, therapists: therapistsOut };
}

// ---------------------------------------------------------------------------
// Open times vs bookings by slot
// ---------------------------------------------------------------------------

/** One snapshot's open times by slot: each therapist once, at their best service. */
function snapshotGrid(rows: SnapshotRow[]): number[] | null {
  const grid = emptyGrid();
  let any = false;
  for (const t of therapistDays(rows).values()) {
    const g = t.best.slots_by_time_14d;
    if (!g) continue;
    any = true;
    g.forEach((n, i) => (grid[i]! += n));
  }
  return any ? grid : null;
}

function balanceRow(
  part: PartOfDay,
  supply: number,
  supplyTotal: number,
  demand: number,
  demandTotal: number,
  minGap: number
): SlotBalance {
  const supplyShare = pct(supply, supplyTotal);
  const demandShare = pct(demand, demandTotal);
  return { part, supply, supplyShare, demand, demandShare, balance: balanceOf(supplyShare, demandShare, minGap) };
}

/**
 * Open times by slot, summed over the range's snapshots (or the latest one if
 * none in the range recorded them), against sessions booked in the range by
 * the slot they take place in.
 */
export function slotComparison(
  rangeSnapshots: SnapshotRow[][],
  latestRows: SnapshotRow[],
  sessions: SessionRow[],
  range: DateRange
): SlotComparison | null {
  let grids = rangeSnapshots.map(snapshotGrid).filter((g): g is number[] => g !== null);
  const fromLatestOnly = grids.length === 0;
  if (fromLatestOnly) {
    const latest = snapshotGrid(latestRows);
    if (!latest) return null;
    grids = [latest];
  }
  const supply = emptyGrid();
  for (const g of grids) g.forEach((n, i) => (supply[i]! += n));

  const demand = emptyGrid();
  for (const s of sessions) {
    if (s.createdAt === null) continue;
    const made = dublinDate(s.createdAt);
    if (made >= range.from && made <= range.to) addToGrid(demand, s.at);
  }

  const supplyTotal = supply.reduce((a, b) => a + b, 0);
  const demandTotal = demand.reduce((a, b) => a + b, 0);
  const cells = WEEKDAYS.flatMap((_, day) =>
    PARTS_OF_DAY.map((part) => {
      const i = slotIndex(day, part);
      return { day, ...balanceRow(part, supply[i]!, supplyTotal, demand[i]!, demandTotal, 2) };
    })
  );
  const s = dayTypeTotals(supply);
  const d = dayTypeTotals(demand);
  const dayTypes = DAY_TYPES.flatMap((type) =>
    PARTS_OF_DAY.map((part) => ({ type, ...balanceRow(part, s[type][part], supplyTotal, d[type][part], demandTotal, 5) }))
  );
  return { snapshotDays: grids.length, fromLatestOnly, supplyTotal, demandTotal, cells, dayTypes };
}
