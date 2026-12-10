// "Therapists" admin page (admin-analytics?action=therapists): each
// therapist's retention, churn and sessions per client, against the Fettle
// average. Counted from the acuity_appointments copy, using the Churn page's
// rules (./churn.ts) but per therapist.
//
// Definitions:
//   - Paid therapy sessions only (individual, couples, youth), as on the Churn
//     page. Cancelled sessions never count; future ones only count as "booked".
//   - Each client and therapist pair is counted on its own: a client who sees
//     two therapists counts once for each.
//   - Retention is monthly, as on the Churn page: for each month, each client
//     the therapist saw that month, from their last session with them in it.
//     Within CHURN_DAYS the client either came back to the same therapist
//     (retained), went to another therapist (moved), or had nothing booked
//     (churned). Over several months these add up, so a client seen in three
//     months counts three times. Clients whose window hasn't closed, or who
//     said they'd continue later, are left out until it has.
//   - Second session: of the clients whose first session with the therapist
//     was in the dates, how many came back to them within CHURN_DAYS.
//   - Sessions per client: of those same new clients, the ones who have
//     finished with the therapist (no session with them for CHURN_DAYS and
//     nothing booked), how many sessions they had with them in all. Clients
//     still seeing the therapist are counted separately, so long courses still
//     in progress don't pull the average down.
//   - Therapist pay: the sessions held in the dates at the standard rates (by
//     the client's session number with that therapist) or their own rate.
//   - The Fettle average is every pair added together, so it compares like
//     with like (a client moving therapist counts as a loss to the first one).
//   - Clients without an email can't be matched across bookings, so they're
//     left out, as on the other boards.

import { DAY_MS } from "../admin-customer-insights/logic.ts";
import {
  CHURN_DAYS,
  type FollowupState,
  SMALL_SAMPLE,
  checkAfter,
  therapyHistories,
} from "./churn.ts";
import {
  type CalendarOption,
  type CustomerHistory,
  type DateRange,
  type NumberedSession,
  MAX_RANGE_DAYS,
  daysInRange,
  finalOn,
  isDate,
  periodsInRange,
} from "./logic.ts";
import { STANDARD_RATES, standardPay } from "./value.ts";

/** Finished clients' total sessions with the therapist, in buckets (last open-ended). */
export const COURSE_BUCKETS = [
  { from: 1, to: 1 },
  { from: 2, to: 3 },
  { from: 4, to: 7 },
  { from: 8, to: 11 },
  { from: 12, to: null },
] as const;

interface Tally {
  sessions: number;
  clients: number;
  newClients: number;
  retained: number;
  moved: number;
  churned: number;
  /** Window still open, or "continue later" with the date to come. */
  undecided: number;
  secondKept: number;
  secondMoved: number;
  secondChurned: number;
  finished: number;
  finishedSessions: number;
  /** New clients still seeing the therapist (seen within CHURN_DAYS, or booked). */
  ongoing: number;
  courses: number[];
  payCents: number;
}

const emptyTally = (): Tally => ({
  sessions: 0,
  clients: 0,
  newClients: 0,
  retained: 0,
  moved: 0,
  churned: 0,
  undecided: 0,
  secondKept: 0,
  secondMoved: 0,
  secondChurned: 0,
  finished: 0,
  finishedSessions: 0,
  ongoing: 0,
  courses: COURSE_BUCKETS.map(() => 0),
  payCents: 0,
});

function addTally(into: Tally, t: Tally) {
  for (const k of Object.keys(t) as (keyof Tally)[]) {
    if (k === "courses") t.courses.forEach((n, i) => (into.courses[i] += n));
    else into[k] += t[k];
  }
}

export interface TherapistFigures {
  /** Sessions held in the dates. */
  sessions: number;
  /** Clients seen in the dates. */
  clients: number;
  /** Clients whose first session with them was in the dates. */
  newClients: number;
  /** Client-months: a client seen in three months counts three times. */
  retained: number;
  moved: number;
  churned: number;
  undecided: number;
  /** retained ÷ (retained + moved + churned). */
  retentionRate: number | null;
  churnRate: number | null;
  movedRate: number | null;
  /** New clients who came back for a second session with them. */
  secondSessionRate: number | null;
  secondDecided: number;
  /** New clients who have finished with them. */
  finished: number;
  /** Finished clients' average sessions with them. */
  sessionsPerClient: number | null;
  /** New clients still seeing them. */
  ongoing: number;
  courses: { from: number; to: number | null; clients: number; share: number | null }[];
  /** Euros, at the standard rates or their own rate. */
  therapistPay: number;
  /** Fewer than SMALL_SAMPLE decided clients. */
  smallSample: boolean;
}

const rate = (a: number, b: number) => (b > 0 ? a / b : null);

function figures(t: Tally): TherapistFigures {
  const decided = t.retained + t.moved + t.churned;
  const secondDecided = t.secondKept + t.secondMoved + t.secondChurned;
  return {
    sessions: t.sessions,
    clients: t.clients,
    newClients: t.newClients,
    retained: t.retained,
    moved: t.moved,
    churned: t.churned,
    undecided: t.undecided,
    retentionRate: rate(t.retained, decided),
    churnRate: rate(t.churned, decided),
    movedRate: rate(t.moved, decided),
    secondSessionRate: rate(t.secondKept, secondDecided),
    secondDecided,
    finished: t.finished,
    sessionsPerClient: t.finished > 0 ? Math.round((t.finishedSessions / t.finished) * 100) / 100 : null,
    ongoing: t.ongoing,
    courses: COURSE_BUCKETS.map((b, i) => ({
      from: b.from,
      to: b.to,
      clients: t.courses[i],
      share: rate(t.courses[i], t.finished),
    })),
    therapistPay: Math.round(t.payCents) / 100,
    smallSample: decided < SMALL_SAMPLE,
  };
}

/** Each pair's figures for one date range; key = calendar id. */
function tallyPairs(
  histories: ReturnType<typeof therapyHistories>,
  range: DateRange,
  followups: Map<string, FollowupState>,
  now: number,
  pay: Map<number, number>
): Map<number, Tally> {
  const out = new Map<number, Tally>();
  const inRange = (s: NumberedSession) => s.at < now && s.date >= range.from && s.date <= range.to;
  for (const h of histories) {
    if (!h.verified) continue;
    const byTherapist = new Map<number, NumberedSession[]>();
    for (const s of h.sessions) {
      if (s.calendarId === null) continue;
      if (!byTherapist.has(s.calendarId)) byTherapist.set(s.calendarId, []);
      byTherapist.get(s.calendarId)!.push(s);
    }
    for (const [calendarId, mine] of byTherapist) {
      const held = mine.filter(inRange);
      const firstWith = mine[0];
      const isNew = inRange(firstWith);
      if (held.length === 0 && !isNew) continue;
      if (!out.has(calendarId)) out.set(calendarId, emptyTally());
      const t = out.get(calendarId)!;
      const followup = followups.get(h.key);
      const after = (s: NumberedSession) => h.sessions.filter((x) => x.at > s.at);

      if (held.length > 0) {
        t.clients++;
        t.sessions += held.length;
        const own = pay.get(calendarId);
        for (const s of held) t.payCents += Math.round((own ?? standardPay(mine.indexOf(s) + 1)) * 100);
        // Each month's last session with them.
        const lastInMonth = new Map<string, NumberedSession>();
        for (const s of held) lastInMonth.set(s.date.slice(0, 7), s);
        for (const last of lastInMonth.values()) {
          const check = checkAfter(last, after(last), followup, now);
          if (!check.windowClosed || check.status === "open" || check.status === "paused") t.undecided++;
          else if (check.status === "churned") t.churned++;
          else if (check.switched) t.moved++;
          else t.retained++;
        }
      }

      if (isNew) {
        t.newClients++;
        const second = checkAfter(firstWith, after(firstWith), followup, now);
        if (second.windowClosed && second.status === "kept") {
          if (second.switched) t.secondMoved++;
          else t.secondKept++;
        } else if (second.status === "churned") t.secondChurned++;

        const last = mine[mine.length - 1];
        const ongoing = last.at > now || last.at + CHURN_DAYS * DAY_MS > now;
        if (ongoing) t.ongoing++;
        else {
          const total = mine.length;
          t.finished++;
          t.finishedSessions += total;
          const b = COURSE_BUCKETS.findIndex((k) => total >= k.from && (k.to === null || total <= k.to));
          t.courses[b]++;
        }
      }
    }
  }
  return out;
}

export interface TherapistRow {
  calendarId: number;
  therapist: string;
  figures: TherapistFigures;
}

export interface TherapistMonth {
  /** First of the month. */
  key: string;
  figures: TherapistFigures;
  /** The Fettle average for the month. */
  fettle: TherapistFigures;
  /** Every window in the month has closed. */
  final: boolean;
}

export interface TherapistStatsReport {
  range: DateRange;
  therapists: TherapistRow[];
  fettle: TherapistFigures;
  /** The chosen therapist's month by month figures; empty with none chosen. */
  series: TherapistMonth[];
  calendarId: number | null;
  churnDays: number;
  standardRates: typeof STANDARD_RATES;
  /** Figures can still change until this date. */
  finalOn: string;
}

export interface TherapistStatsParams {
  range: DateRange;
  calendarId: number | null;
}

export function parseTherapistStatsParams(search: URLSearchParams): TherapistStatsParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > MAX_RANGE_DAYS) return "The date range can be at most three years";
  const calendar = search.get("calendar");
  if (calendar !== null && !/^\d+$/.test(calendar)) return "calendar must be a calendar id";
  return { range, calendarId: calendar === null ? null : Number(calendar) };
}

export function therapistStatsReport(input: {
  histories: CustomerHistory[];
  followups: Map<string, FollowupState>;
  calendars: CalendarOption[];
  params: TherapistStatsParams;
  now: number;
  pay?: Map<number, number>;
}): TherapistStatsReport {
  const { followups, calendars, params, now } = input;
  const pay = input.pay ?? new Map<number, number>();
  const therapy = therapyHistories(input.histories);
  const names = new Map(calendars.map((c) => [c.id, c.name]));
  const nameOf = (id: number) => names.get(id) ?? `Calendar ${id}`;
  const sum = (tallies: Map<number, Tally>) => {
    const total = emptyTally();
    for (const t of tallies.values()) addTally(total, t);
    return total;
  };

  const pairs = tallyPairs(therapy, params.range, followups, now, pay);
  const therapists = [...pairs]
    .filter(([, t]) => t.clients > 0 || t.newClients > 0)
    .map(([calendarId, t]) => ({ calendarId, therapist: nameOf(calendarId), figures: figures(t) }))
    .sort((a, b) => b.figures.clients - a.figures.clients || a.therapist.localeCompare(b.therapist));

  const today = new Date(now).toISOString().slice(0, 10);
  const series =
    params.calendarId === null
      ? []
      : periodsInRange(params.range, "month").map((period) => {
          const month = tallyPairs(therapy, period, followups, now, pay);
          return {
            key: period.key,
            figures: figures(month.get(params.calendarId!) ?? emptyTally()),
            fettle: figures(sum(month)),
            final: finalOn(period.to, CHURN_DAYS) <= today,
          };
        });

  return {
    range: params.range,
    therapists,
    fettle: figures(sum(pairs)),
    series,
    calendarId: params.calendarId,
    churnDays: CHURN_DAYS,
    standardRates: STANDARD_RATES,
    finalOn: finalOn(params.range.to, CHURN_DAYS),
  };
}
