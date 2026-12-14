// Figures for Admin > Email > Hub emails: what admin_hub_email_stats returns
// per email type, turned into numbers, rates and the period to ask for.
// Counts only: the table behind it holds no addresses, names or subjects.

export type StatsPeriod = "7d" | "30d" | "90d";

export const STATS_PERIODS: { key: StatsPeriod; label: string; days: number }[] = [
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
];

export interface HubEmailStats {
  sent: number;
  failed: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  /** Different people it went to; 0 for emails sent to a list of staff. */
  recipients: number;
  /** How many of these came from Resend's history rather than live. */
  imported: number;
  lastSent: string | null;
}

export interface HubEmailStatsRow {
  email_type: string;
  sent: number | string;
  failed: number | string;
  delivered: number | string;
  opened: number | string;
  clicked: number | string;
  bounced: number | string;
  complained: number | string;
  recipients: number | string;
  imported: number | string;
  last_sent: string | null;
}

export const EMPTY_STATS: HubEmailStats = {
  sent: 0,
  failed: 0,
  delivered: 0,
  opened: 0,
  clicked: 0,
  bounced: 0,
  complained: 0,
  recipients: 0,
  imported: 0,
  lastSent: null,
};

/**
 * [from, to) for a period, in whole days up to the end of today, so the
 * query is the same all day and the figures can be cached.
 */
export function periodRange(period: StatsPeriod, now: Date = new Date()): { from: string; to: string } {
  const days = STATS_PERIODS.find((p) => p.key === period)?.days ?? 30;
  const end = new Date(now);
  end.setHours(24, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  return { from: start.toISOString(), to: end.toISOString() };
}

// BIGINT can come back as a string; never let one turn into NaN.
const count = (value: number | string | null | undefined) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function toStats(row: HubEmailStatsRow): HubEmailStats {
  return {
    sent: count(row.sent),
    failed: count(row.failed),
    delivered: count(row.delivered),
    opened: count(row.opened),
    clicked: count(row.clicked),
    bounced: count(row.bounced),
    complained: count(row.complained),
    recipients: count(row.recipients),
    imported: count(row.imported),
    lastSent: row.last_sent ?? null,
  };
}

export function statsByType(rows: HubEmailStatsRow[]): Map<string, HubEmailStats> {
  return new Map(rows.map((row) => [row.email_type, toStats(row)]));
}

/** Totals across several emails. People aren't added up: one person can get several. */
export function sumStats(list: HubEmailStats[]): HubEmailStats {
  return list.reduce<HubEmailStats>(
    (total, s) => ({
      sent: total.sent + s.sent,
      failed: total.failed + s.failed,
      delivered: total.delivered + s.delivered,
      opened: total.opened + s.opened,
      clicked: total.clicked + s.clicked,
      bounced: total.bounced + s.bounced,
      complained: total.complained + s.complained,
      recipients: 0,
      imported: total.imported + s.imported,
      lastSent: !total.lastSent || (s.lastSent && s.lastSent > total.lastSent) ? s.lastSent : total.lastSent,
    }),
    { ...EMPTY_STATS }
  );
}

/** "61%", "2.5%" under 10%, or "n/a" when there's nothing to divide by. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "n/a";
  const value = (part / whole) * 100;
  if (value > 0 && value < 10) return `${Number(value.toFixed(1))}%`;
  return `${Math.round(value)}%`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-IE");
}
