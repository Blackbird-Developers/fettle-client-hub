import { describe, expect, it } from 'vitest';
import type { Band } from '../../supabase/functions/admin-availability/logic.ts';
import { bandSummary, daysAway, insightsQuery, noTimesRate, scarceParts } from './availabilityInsights';

const band = (key: Band['key'], over: Partial<Band> = {}): Band => ({
  key,
  days: 10,
  minSlots: 1,
  maxSlots: 5,
  avgSlots: 3,
  avgFillRate: 80,
  slotViews: 100,
  pickRate: 50,
  noTimesRate: 10,
  helpRate: 5,
  bookingsPerDay: 4,
  funnelBookedPerDay: 2,
  ...over,
});

describe('availabilityInsights helpers', () => {
  it('builds the query for the last N days', () => {
    expect(insightsQuery(30, '2026-12-10', 'couples')).toBe('from=2026-11-11&to=2026-12-10&service=couples');
  });

  it('works out the no-times share', () => {
    expect(noTimesRate({ noTimes: 1, slotViews: 3 })).toBe(33.3);
    expect(noTimesRate({ noTimes: 0, slotViews: 0 })).toBeNull();
  });

  it('compares the low and high bands in a sentence', () => {
    expect(bandSummary([band('low', { pickRate: 31.5, bookingsPerDay: 3.2 }), band('normal'), band('high', { pickRate: 58, bookingsPerDay: 5 })])).toBe(
      '31.5% of visitors on Date & time picked a time on low-availability days, against 58% on high days, and bookings averaged 3.2 a day when availability was low and 5 when it was high.'
    );
    expect(bandSummary([band('low', { pickRate: null }), band('high', { pickRate: null })])).toBe(
      'Bookings averaged 4 a day when availability was low and 4 when it was high.'
    );
    expect(bandSummary(null)).toBeNull();
  });

  it('says how far away the first open time is', () => {
    const now = Date.parse('2026-12-10T08:00:00Z');
    expect(daysAway('2026-12-10T15:00:00Z', now)).toBe('Today');
    expect(daysAway('2026-12-11T09:00:00Z', now)).toBe('Tomorrow');
    expect(daysAway('2026-12-15T09:00:00Z', now)).toBe('In 5 days');
    expect(daysAway(null, now)).toBe('None in 2 months');
  });

  it('finds times of day where bookings outrun open times', () => {
    expect(
      scarceParts([
        { part: 'morning', supply: 60, supplyShare: 60, booked: 20, bookedShare: 20 },
        { part: 'afternoon', supply: 30, supplyShare: 30, booked: 35, bookedShare: 35 },
        { part: 'evening', supply: 10, supplyShare: 10, booked: 45, bookedShare: 45 },
      ]).map((t) => t.part)
    ).toEqual(['evening']);
  });
});
