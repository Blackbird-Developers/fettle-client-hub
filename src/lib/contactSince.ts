import type { CustomerFollowup } from "./customerFollowups";

// A client has one contact record, shared by every admin page. Each page
// lists them because of something that happened (a session, a missed call, a
// bundle running low), and only contact since then counts there: being
// called about session 2 doesn't mean they've been called about session 3.
//
// Sales Tasks closes its tasks by the same rule: in the database
// (sync_sales_tasks_with_contact) and in the daily run (contactClosure in
// supabase/functions/sales-tasks/logic.ts).

const toMs = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

/** When staff last marked the client contacted or logged an outcome, if that was since `since`. */
export function contactedSince(followup: CustomerFollowup | undefined, since: number): number | null {
  if (!followup) return null;
  const times = [
    followup.contacted ? toMs(followup.contacted_at) : NaN,
    // A cleared outcome was logged by mistake, so it doesn't count.
    followup.outcome ? toMs(followup.outcome_at) : NaN,
  ].filter((ms) => ms >= since);
  return times.length > 0 ? Math.max(...times) : null;
}

/**
 * The contact record as a page should show it for something that happened at
 * `since`: "contacted" or an outcome from before then is left off, and the
 * note and number of attempts stay. Returns the same object if all of it counts.
 *
 * `callFrom` is for calls planned for later (a psychiatry follow-up): a plain
 * "contacted" only counts from then. An outcome counts from `since` either way.
 */
export function followupSince(
  followup: CustomerFollowup | undefined,
  since: number | null,
  callFrom: number | null = since
): CustomerFollowup | undefined {
  if (!followup || since === null) return followup;
  const hasOutcome = followup.outcome !== null;
  const outcomeCounts = hasOutcome && toMs(followup.outcome_at) >= since;
  // Logging an outcome such as Booked means they were reached, even if they
  // were first marked contacted before this.
  const reached = outcomeCounts && followup.outcome !== "no_answer";
  const contactCounts =
    followup.contacted && (reached || toMs(followup.contacted_at) >= Math.max(since, callFrom ?? since));

  if (contactCounts === followup.contacted && outcomeCounts === hasOutcome) return followup;
  return {
    ...followup,
    ...(!contactCounts && { contacted: false, contacted_at: null, contacted_by: null, contacted_by_email: null }),
    ...(!outcomeCounts && {
      outcome: null,
      outcome_at: null,
      outcome_by: null,
      outcome_by_email: null,
      not_continuing_reasons: null,
      not_continuing_other: null,
      follow_up_due: null,
    }),
  };
}

/** What put a client on a page, and when a planned call is due (see followupSince). */
export interface ContactSince {
  at: string | number | null;
  callFrom?: string | null;
}

const instant = (value: string | number | null | undefined): number | null => {
  const ms = typeof value === "string" ? Date.parse(value) : (value ?? NaN);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * followupSince for a whole list, by customer key. A client listed more than
 * once (two bundles, say) goes by the latest of their rows.
 */
export function followupsSince<R>(
  rows: readonly R[],
  keyOf: (row: R) => string,
  sinceOf: (row: R) => ContactSince,
  byKey: ReadonlyMap<string, CustomerFollowup>
): Map<string, CustomerFollowup> {
  const latest = new Map<string, { at: number | null; callFrom: number | null }>();
  for (const row of rows) {
    const key = keyOf(row);
    const since = sinceOf(row);
    const at = instant(since.at);
    const current = latest.get(key);
    if (!current || (at ?? 0) > (current.at ?? 0)) latest.set(key, { at, callFrom: instant(since.callFrom) });
  }
  const result = new Map<string, CustomerFollowup>();
  for (const [key, { at, callFrom }] of latest) {
    const followup = followupSince(byKey.get(key), at, callFrom);
    if (followup) result.set(key, followup);
  }
  return result;
}

/**
 * They're marked contacted, but only for something earlier than the page is
 * about, so marking them again has to save a new time.
 */
export function wasContactedBefore(
  saved: CustomerFollowup | undefined,
  shown: CustomerFollowup | undefined
): boolean {
  return saved?.contacted === true && shown?.contacted !== true;
}
