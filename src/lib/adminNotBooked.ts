// Front-end helpers for the Not booked back page: the admin-analytics query,
// its settings in the URL, labels and the CSV export. The list comes from
// supabase/functions/admin-analytics/notBooked.ts.

import type { DateRange } from "../../supabase/functions/admin-analytics/logic.ts";
import type {
  BundleState,
  CheckinSummary,
  NotBookedCheckin,
  NotBookedReport,
  NotBookedRow,
  NotBookedStatus,
} from "../../supabase/functions/admin-analytics/notBooked.ts";
import { csvCell, SERVICE_LABELS } from "./adminChurn";
import { STOP_REASON_SHORT } from "./checkin";

export type NotBookedClient = NotBookedRow & {
  name: string | null;
  email: string | null;
  phone: string | null;
  sessionType: string | null;
  /** Their day-7 check-in; missing from responses before check-ins existed. */
  checkin?: NotBookedCheckin | null;
};

export type NotBookedResponse = Omit<NotBookedReport, "rows"> & {
  generatedAt: string;
  data: { lastRefreshedAt: string; historyComplete: boolean };
  rows: NotBookedClient[];
  /** The check-in groups compared; null or missing when there are none. */
  checkins?: CheckinSummary | null;
};

export function isNotBookedResponse(
  value: unknown,
): value is NotBookedResponse {
  const v = value as Partial<NotBookedResponse> | null;
  return (
    !!v && Array.isArray(v.rows) && !!v.totals && typeof v.hours === "number"
  );
}

/** Days offered, ending today. */
export const NOT_BOOKED_PERIODS = [7, 14, 30, 90] as const;
export type NotBookedPeriod = (typeof NOT_BOOKED_PERIODS)[number];
export const DEFAULT_NOT_BOOKED_PERIOD: NotBookedPeriod = 30;

export type NotBookedShow = NotBookedStatus | "all";

export interface NotBookedSettings {
  days: NotBookedPeriod;
  calendarId: number | null;
  show: NotBookedShow;
}

export function readNotBookedSettings(
  search: URLSearchParams,
): NotBookedSettings {
  const days = Number(search.get("days"));
  const therapist = search.get("therapist") ?? "";
  const show = search.get("show");
  return {
    days: (NOT_BOOKED_PERIODS as readonly number[]).includes(days)
      ? (days as NotBookedPeriod)
      : DEFAULT_NOT_BOOKED_PERIOD,
    calendarId: /^\d+$/.test(therapist) ? Number(therapist) : null,
    show: show === "booked_late" || show === "all" ? show : "not_booked",
  };
}

export function notBookedToSearch(
  settings: NotBookedSettings,
): URLSearchParams {
  const search = new URLSearchParams();
  if (settings.days !== DEFAULT_NOT_BOOKED_PERIOD)
    search.set("days", String(settings.days));
  if (settings.calendarId !== null)
    search.set("therapist", String(settings.calendarId));
  if (settings.show !== "not_booked") search.set("show", settings.show);
  return search;
}

/** The last `days` days, today included. */
export function daysRange(days: number, today: string): DateRange {
  const from = new Date(
    Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  return { from, to: today };
}

export function notBookedQuery(
  settings: NotBookedSettings,
  today: string,
): string {
  const range = daysRange(settings.days, today);
  const search = new URLSearchParams({
    action: "not-booked",
    from: range.from,
    to: range.to,
  });
  if (settings.calendarId !== null)
    search.set("calendar", String(settings.calendarId));
  return search.toString();
}

export const BUNDLE_LABELS: Record<BundleState, string> = {
  using: "On a bundle",
  had: "Had a bundle",
  none: "No bundle",
};

export const STATUS_LABELS: Record<NotBookedStatus, string> = {
  not_booked: "No booking yet",
  booked_late: "Booked later",
};

const shortDay = (ms: number) =>
  new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "Europe/Dublin" });

/** One line for a client's day-7 check-in, or null when there wasn't one. */
export function checkinLabel(checkin: NotBookedCheckin | null | undefined): string | null {
  if (!checkin) return null;
  if (checkin.arm === "holdout") return "No check-in (comparison group)";
  if (checkin.status === "failed") return "Check-in didn't send";
  if (checkin.status === "claimed") return "Check-in sending";
  const sent = `Check-in emailed ${shortDay(checkin.at)}`;
  if (checkin.choice === "book") return `${sent} · Opened booking`;
  if (checkin.choice === "times") return `${sent} · Looked at times`;
  if (checkin.choice === "stop")
    return `${sent} · Stopping for now${checkin.reason ? `: ${STOP_REASON_SHORT[checkin.reason]}` : ""}`;
  return sent;
}

export function notBookedCsv(rows: NotBookedClient[]): string {
  const header = [
    "Name",
    "Email",
    "Phone",
    "Last session",
    "Service",
    "Therapist",
    "Sessions",
    "Sessions with therapist",
    "Bundle",
    "Status",
    "Booked on",
    "Next session",
    "Check-in",
  ];
  const iso = (ms: number | null) =>
    ms === null ? null : new Date(ms).toISOString().slice(0, 10);
  return [
    header.join(","),
    ...rows.map((r) =>
      [
        r.name,
        r.email,
        r.phone,
        iso(r.sessionAt),
        SERVICE_LABELS[r.service],
        r.therapist,
        r.sessions,
        r.sessionsWithTherapist,
        BUNDLE_LABELS[r.bundle],
        STATUS_LABELS[r.status],
        iso(r.bookedAt),
        iso(r.nextSessionAt),
        checkinLabel(r.checkin),
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");
}
