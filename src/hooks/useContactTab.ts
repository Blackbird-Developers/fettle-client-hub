import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type ContactTab,
  DEFAULT_CONTACT_TAB,
  contactTabCounts,
  inContactTab,
} from "@/lib/contactOutcomes";
import type { CustomerFollowup } from "@/lib/customerFollowups";

const NONE: ReadonlySet<string> = new Set();

/** keyOf for rows keyed by `key` (most admin tables). */
export function rowKey<R extends { key: string }>(row: R): string {
  return row.key;
}

/**
 * The contact tabs on an admin table: which rows the chosen tab shows, and
 * how many each tab holds. "Not contacted" is the default.
 *
 * A row you update stays in view until you switch tabs, so logging "No
 * answer" doesn't whisk it away before you've sent the WhatsApp or note.
 * `ready` is false while follow-ups are loading: nothing is kept until then,
 * or every row would stick under "Not contacted".
 *
 * Pass `rows` and `keyOf` that keep their identity between renders (memoised
 * rows, a module-level keyOf): the visible rows are memoised on them.
 */
export function useContactTab<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  byKey: ReadonlyMap<string, CustomerFollowup>,
  ready: boolean,
  initial: ContactTab = DEFAULT_CONTACT_TAB,
) {
  const [tab, setTabState] = useState<ContactTab>(initial);
  const [kept, setKept] = useState<ReadonlySet<string>>(NONE);

  const visible = useMemo(
    () =>
      rows.filter((row) => {
        const key = keyOf(row);
        return inContactTab(byKey.get(key), tab) || kept.has(key);
      }),
    [rows, keyOf, byKey, tab, kept],
  );
  const signature = visible.map(keyOf).join("\u0000");

  useEffect(() => {
    if (!ready || tab === "all") return;
    setKept((previous) => {
      const next = new Set(signature ? signature.split("\u0000") : []);
      return next.size === previous.size &&
        [...next].every((key) => previous.has(key))
        ? previous
        : next;
    });
  }, [signature, ready, tab]);

  const setTab = useCallback((next: ContactTab) => {
    setKept(NONE);
    setTabState(next);
  }, []);

  const counts = useMemo(
    () => contactTabCounts(rows.map(keyOf), byKey),
    [rows, keyOf, byKey],
  );
  /** Rows still shown here although their status has moved to another tab. */
  const moved =
    tab === "all"
      ? 0
      : visible.filter((row) => !inContactTab(byKey.get(keyOf(row)), tab))
          .length;

  return { tab, setTab, counts, rows: visible, moved };
}
