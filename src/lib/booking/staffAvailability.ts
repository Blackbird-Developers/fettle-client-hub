// Open times for the admin Availability page, where staff check who's free
// while on the phone. Uses the booking wizard's own availability calls and
// rules, so staff see what clients can book. Nothing here calls track(), so
// looking things up never counts in the booking funnel.

import { type SlotSource, fetchDayTimes, fetchMonthDates, MONTHS_AHEAD } from './availability';
import {
  type PublicTypeIds,
  type TherapistRow,
  type TherapyService,
  calendarIdOf,
  consultationsOffered,
  isBookable,
  isPsychologist,
  offersService,
  sessionTypeId,
} from './therapists';
import {
  type AvailableDay,
  type TimeOfDayFilter,
  addMonthsToKey,
  cleanDays,
  dublinDateKey,
  isDayAllowed,
  matchesTimeOfDay,
} from './time';

export type StaffService = TherapyService | 'psychologist';

export interface StaffTherapist {
  id: string;
  name: string;
  source: SlotSource;
}

/** Therapists clients can book for a service, by name. Psychologists use their first consultation type. */
export function therapistsForService(
  rows: TherapistRow[],
  service: StaffService,
  publicTypeIds: PublicTypeIds
): StaffTherapist[] {
  const out: StaffTherapist[] = [];
  for (const row of rows) {
    if (!isBookable(row)) continue;
    const psychologist = isPsychologist(row);
    let typeId: string | null = null;
    if (service === 'psychologist') typeId = consultationsOffered(row, publicTypeIds)[0]?.typeId ?? null;
    else if (!psychologist && offersService(row, service, publicTypeIds)) typeId = sessionTypeId(row, service);
    if (typeId) {
      out.push({ id: String(row.id), name: row.name.trim(), source: { typeId, calendarId: calendarIdOf(row), psychologist } });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Runs at most `limit` tasks at once; a task cancelled while waiting never starts. */
export function createLimiter(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      return await task();
    } finally {
      // Hand the place to the next task, or free it.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/** Days looked at when a time of day is chosen, so a rare evening slot doesn't load months of times. */
export const MAX_DAYS_PROBED = 10;

/**
 * The next `count` open days with a time matching the filter, or just `date`
 * when one is given. `truncated` means the search stopped before finding them all.
 */
export async function findOpenDays(
  source: SlotSource,
  options: { count: number; filter: TimeOfDayFilter; date?: string | null; now?: Date }
): Promise<{ days: AvailableDay[]; truncated: boolean }> {
  const now = options.now ?? new Date();
  const rules = { psychologist: source.psychologist, now };
  const load = async (date: string): Promise<AvailableDay | null> => {
    const [day] = cleanDays([{ date, times: await fetchDayTimes(source, date) }], rules);
    const times = day?.times.filter((t) => matchesTimeOfDay(t, options.filter)) ?? [];
    return times.length ? { date, times } : null;
  };

  if (options.date) {
    const day = isDayAllowed(options.date, rules) ? await load(options.date) : null;
    return { days: day ? [day] : [], truncated: false };
  }

  const days: AvailableDay[] = [];
  let probes = 0;
  const start = dublinDateKey(now).slice(0, 7);
  for (let i = 0; i < MONTHS_AHEAD; i++) {
    const dates = (await fetchMonthDates(source, addMonthsToKey(start, i))).filter((d) => isDayAllowed(d, rules));
    for (const date of dates) {
      if (probes >= MAX_DAYS_PROBED) return { days, truncated: true };
      probes++;
      const day = await load(date);
      if (day) days.push(day);
      if (days.length >= options.count) return { days, truncated: false };
    }
  }
  return { days, truncated: false };
}
