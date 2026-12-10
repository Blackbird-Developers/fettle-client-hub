// Admin › Therapist pay: what Fettle pays each therapist (Acuity calendar)
// per session. The First 30 days board takes it off new clients' cash.
import { STANDARD_RATES } from "../../supabase/functions/admin-analytics/value.ts";

export { STANDARD_RATES };

/** "Sessions 1–3", "Sessions 8+". */
export function tierLabel(tier: { from: number; to: number | null }): string {
  return tier.to === null ? `Sessions ${tier.from}+` : `Sessions ${tier.from}–${tier.to}`;
}

export interface TherapistPayRow {
  calendarId: number;
  name: string;
  /** Last therapy or assessment session (ms), past or booked. */
  lastSession: number | null;
  /** Sessions held in the last 90 days. */
  recentSessions: number;
  /** The therapist's own flat euros per session; null = standard rates. */
  pay: number | null;
}

/** admin_therapist_pay() rows: [calendar_id, name, last ms, recent count, pay or null]. */
export function parseTherapistPayRows(raw: unknown): TherapistPayRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: TherapistPayRow[] = [];
  for (const item of raw) {
    if (!Array.isArray(item)) continue;
    const [id, name, last, recent, pay] = item;
    if (typeof id !== "number" || typeof name !== "string") continue;
    const amount = pay === null || pay === undefined ? null : Number(pay);
    rows.push({
      calendarId: id,
      name: name.trim(),
      lastSession: typeof last === "number" ? last : null,
      recentSessions: typeof recent === "number" ? recent : 0,
      pay: amount !== null && Number.isFinite(amount) ? amount : null,
    });
  }
  return rows;
}

/** Active (a session in the last 90 days) first, then by name. */
export function sortTherapists(rows: TherapistPayRow[]): TherapistPayRow[] {
  return [...rows].sort(
    (a, b) => Number(b.recentSessions > 0) - Number(a.recentSessions > 0) || a.name.localeCompare(b.name)
  );
}

/** A typed amount as euros, or an error message. */
export function parsePayInput(text: string): number | string {
  const cleaned = text.replace(/[€,\s]/g, "");
  if (cleaned === "") return "Enter an amount";
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return "Use a number like 45 or 47.50";
  const value = Number(cleaned);
  if (value > 10000) return "That looks too high";
  return value;
}
