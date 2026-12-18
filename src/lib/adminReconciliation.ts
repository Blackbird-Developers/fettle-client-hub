// Front-end rules for the admin Reconciliation page: which sessions each tab
// shows, the year chart's rows and the CSV export. The statuses themselves
// come from supabase/functions/admin-reconciliation (logic.ts).

import {
  type MonthTotals,
  type PaymentColour,
  type PaymentStatus,
  type ReconRow,
  type ReconTotals,
  type ReconciliationResponse,
  PAID_BY_LABELS,
  STATUS_LABELS,
  euros,
  monthlyTotals,
  totalsOf,
} from "../../supabase/functions/admin-reconciliation/logic.ts";
import { csvCell } from "./adminChurn";
import type { DayRange } from "./datePresets";

export type { MonthTotals, PaymentColour, PaymentStatus, ReconRow, ReconTotals, ReconciliationResponse };
export { PAID_BY_LABELS, STATUS_LABELS, euros, monthlyTotals, totalsOf };

const TIME_ZONE = "Europe/Dublin";

export type ReconFilter = "not_paid" | "paid_late" | "check" | "paid" | "no_charge" | "all";

export const RECON_FILTERS: { id: ReconFilter; label: string; empty: string }[] = [
  { id: "not_paid", label: "Never paid", empty: "Every session in these dates was paid, or had nothing to pay." },
  { id: "paid_late", label: "Paid late", empty: "No session in these dates was paid after its deadline." },
  { id: "check", label: "To check", empty: "Nothing to check in these dates." },
  { id: "paid", label: "Paid", empty: "No paid sessions in these dates." },
  { id: "no_charge", label: "No charge", empty: "No free or insurer-billed sessions in these dates." },
  { id: "all", label: "All", empty: "No sessions in these dates." },
];

export function matchesFilter(row: ReconRow, filter: ReconFilter): boolean {
  switch (filter) {
    case "not_paid":
      return row.colour === "red";
    case "paid_late":
      return row.status === "paid" && row.onTime === false;
    case "check":
      return row.check;
    case "paid":
      return row.status === "paid";
    case "no_charge":
      return row.status === "no_charge" || row.status === "insurer";
    case "all":
      return true;
  }
}

/** The status as shown: "Paid (noted in Acuity)" when Acuity is the only record of the payment. */
export function statusLabel(row: { status: PaymentStatus; paidBy?: ReconRow["paidBy"] | null }): string {
  return row.status === "paid" && row.paidBy === "acuity" ? "Paid (noted in Acuity)" : STATUS_LABELS[row.status];
}

/** Not paid (Live page): red past the 48-hour deadline, orange for late bookings still in time. */
export function isUnpaidSoon(s: { payment?: { status: PaymentStatus } | null }): boolean {
  const status = s.payment?.status;
  return status === "overdue" || status === "in_time" || status === "held_unpaid";
}

/** The Dublin date of a time, "2026-12-18". */
export function dublinDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
}

/** "Fri, 18 Dec, 15:00" (Dublin). */
export function sessionWhen(ms: number): string {
  return new Date(ms).toLocaleString("en-IE", {
    timeZone: TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "12 Dec 2026" (Dublin). */
export function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-IE", { timeZone: TIME_ZONE, day: "numeric", month: "short", year: "numeric" });
}

/** Sessions that haven't started, soonest first. */
export function upcomingRows(rows: readonly ReconRow[], now: number): ReconRow[] {
  return rows.filter((r) => r.at > now).sort((a, b) => a.at - b.at || a.id - b.id);
}

/** Sessions that have started, in the picked dates, latest first. */
export function pastRows(rows: readonly ReconRow[], range: DayRange, now: number): ReconRow[] {
  return rows
    .filter((r) => r.at <= now)
    .filter((r) => {
      const day = dublinDay(r.at);
      return day >= range.from && day <= range.to;
    })
    .sort((a, b) => b.at - a.at || b.id - a.id);
}

/** How it was paid, in a line: "Card, matched by the client's email · 12 Dec 2026, late". */
export function paidLine(row: ReconRow): string | null {
  // "Noted in Acuity" is already in the status.
  if (row.status !== "paid" || !row.paidBy || row.paidBy === "acuity") return null;
  const parts: string[] = [PAID_BY_LABELS[row.paidBy]];
  if (row.paidAt !== null) parts.push(`${shortDate(row.paidAt)}${row.onTime === false ? ", late" : ""}`);
  return parts.join(" · ");
}

/** Search by client name, email, phone or therapist. */
export function matchesQuery(row: ReconRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [row.name, row.email, row.phone, row.therapist].some((v) => (v ?? "").toLowerCase().includes(q));
}

export interface ChartMonth {
  month: string;
  label: string;
  paidOnTime: number;
  paidLate: number;
  paidOther: number;
  neverPaid: number;
  notPaidYet: number;
  noCharge: number;
  unknown: number;
  neverPaidCents: number;
  sessions: number;
}

export function chartMonths(months: readonly MonthTotals[]): ChartMonth[] {
  return months.map((m) => ({
    month: m.month,
    label: new Date(`${m.month}-01T12:00:00Z`).toLocaleDateString("en-IE", { month: "short", year: "2-digit" }),
    paidOnTime: m.paidOnTime,
    paidLate: m.paidLate,
    paidOther: m.paidOther,
    neverPaid: m.heldUnpaid,
    notPaidYet: m.inTime + m.overdue,
    noCharge: m.noCharge + m.insurer,
    unknown: m.unknown,
    neverPaidCents: m.heldUnpaidCents,
    sessions: m.sessions,
  }));
}

/** Share as "4.2%"; "–" when there's nothing to divide. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "–";
  const value = (part / whole) * 100;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}%`;
}

export function reconciliationCsv(rows: readonly ReconRow[]): string {
  const header = [
    "Session",
    "Client",
    "Email",
    "Phone",
    "Therapist",
    "Type",
    "Price (EUR)",
    "Status",
    "How paid",
    "Paid on",
    "On time",
    "Labels",
    "Note",
  ];
  const lines = rows.map((r) =>
    [
      new Date(r.at).toLocaleString("en-IE", { timeZone: TIME_ZONE }),
      r.name,
      r.email,
      r.phone,
      r.therapist,
      r.type,
      r.priceCents === null ? null : (r.priceCents / 100).toFixed(2),
      statusLabel(r),
      r.paidBy ? PAID_BY_LABELS[r.paidBy] : null,
      r.paidAt === null ? null : new Date(r.paidAt).toLocaleString("en-IE", { timeZone: TIME_ZONE }),
      r.onTime === null ? null : r.onTime ? "Yes" : "No",
      r.labels.join("; ") || null,
      r.note,
    ]
      .map(csvCell)
      .join(",")
  );
  return [header.map(csvCell).join(","), ...lines].join("\n");
}
