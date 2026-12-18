// The admin Receipts page: labels, the receipts sent from the hub, and (until
// sending is switched on) the CSV that the old receipt tool imports. The list
// comes from the admin-receipts function (payment rules in
// supabase/functions/admin-receipts/logic.ts, receipt rules in receipt.ts).

import {
  type ReceiptRow,
  type ReceiptStatus,
  type ReceiptsView,
  SOURCE_LABELS,
} from "../../supabase/functions/admin-receipts/logic.ts";
import {
  MAX_SEND,
  RECEIPT_REPLY_TO,
  SENDABLE,
  formatReceiptNumber,
  seriesAfter,
} from "../../supabase/functions/admin-receipts/receipt.ts";
import { csvCell } from "./adminChurn";

export type { ReceiptRow, ReceiptStatus };
export { MAX_SEND, RECEIPT_REPLY_TO, SENDABLE, SOURCE_LABELS };

/** A receipt the hub has issued for a session. */
export interface IssuedReceipt {
  receiptNumber: string;
  amount: number;
  issuedAt: string;
  /** When it was last emailed; null when the email didn't go. */
  sentAt: string | null;
  sendCount: number;
  lastError: string | null;
}

export interface SendingState {
  /** False until the receipts migration is applied: the page keeps the CSV export. */
  available: boolean;
  /** The next receipt number, or null until staff set the series. */
  nextNumber: string | null;
  /** Issued receipts by appointment id. */
  issued: Record<string, IssuedReceipt>;
}

export interface ReceiptsResponse extends ReceiptsView {
  /** Set when the list is one client's sessions (by email) rather than a day's. */
  email?: string;
  notices: string[];
  diagnostics: { appointments: number; rows: number; acuityRequests: number; stripeRequests: number; durationMs: number };
  /** Absent from functions deployed before receipts could be sent. */
  sending?: SendingState;
}

export interface SendResult {
  appointmentId: number;
  ok: boolean;
  receiptNumber?: string;
  error?: string;
}

export interface SendResponse {
  results: SendResult[];
  sent: number;
  failed: number;
}

/** Which sessions the page lists: one day's, or one client's from any year. */
export type ReceiptsScope = { date: string } | { email: string };

/** The cache key for a scope's list. */
export function receiptsKey(scope: ReceiptsScope): readonly string[] {
  return "email" in scope ? ["admin-receipts", "client", scope.email] : ["admin-receipts", scope.date];
}

/** A typed email address, tidied, or null when it isn't a full address. */
export function clientEmail(text: string): string | null {
  const email = text.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** A session's day for the client list, e.g. "Thu 14 Mar 2024". */
export function sessionDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The number after `last` (FE6015T gives FE6016T), or null if it isn't a receipt number. */
export function numberAfter(last: string): string | null {
  const series = seriesAfter(last);
  return series ? formatReceiptNumber(series) : null;
}

/** The page's data with the results of a send folded in, until it reloads. */
export function withSendResults(
  data: ReceiptsResponse,
  results: SendResult[],
  amounts: Record<number, number>,
  now: string,
): ReceiptsResponse {
  if (!data.sending) return data;
  const issued = { ...data.sending.issued };
  for (const r of results) {
    if (!r.receiptNumber || issued[String(r.appointmentId)]) continue;
    issued[String(r.appointmentId)] = {
      receiptNumber: r.receiptNumber,
      amount: amounts[r.appointmentId] ?? 0,
      issuedAt: now,
      sentAt: r.ok ? now : null,
      sendCount: r.ok ? 1 : 0,
      lastError: r.ok ? null : "not_sent",
    };
  }
  return { ...data, sending: { ...data.sending, issued } };
}

export function isReceiptsResponse(value: unknown): value is ReceiptsResponse {
  const v = value as Partial<ReceiptsResponse> | null;
  return !!v && typeof v.date === "string" && Array.isArray(v.rows) && !!v.counts && Array.isArray(v.notices);
}

export const STATUS_LABELS: Record<ReceiptStatus, { label: string; description: string }> = {
  ready: { label: "Ready", description: "Paid, and the amount is known." },
  check: { label: "To check", description: "Needs a receipt, but check the amount first." },
  unpaid: { label: "Not paid", description: "No payment found yet." },
  free: { label: "Free", description: "Nothing paid (free or referral credit)." },
  insurer: { label: "Insurer", description: "Billed to the insurer, so no client receipt." },
};

/** Statuses a person can tick for a receipt. */
export const SELECTABLE: ReadonlySet<ReceiptStatus> = new Set(["ready", "check", "unpaid"]);

/** The day before `date` or after it (YYYY-MM-DD). */
export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Receipt numbers counting up from the first: its last run of digits goes up,
 * keeping leading zeros and any letters after it (FE6015T, FE6016T, ...).
 */
export function receiptNumbers(first: string, count: number): string[] | null {
  const match = first.trim().match(/^(.*?)(\d+)([A-Za-z-]*)$/);
  if (!match) return null;
  const [, prefix, digits, suffix] = match;
  const start = parseInt(digits, 10);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(digits.length, "0")}${suffix}`);
}

/** The number after the last one handed out, for next time. */
export function nextReceiptNumber(first: string, used: number): string | null {
  const numbers = receiptNumbers(first, used + 1);
  return numbers ? numbers[used] : null;
}

/** An amount typed by staff ("80.5", "€80.50", "80,50"), or null if it isn't one. */
export function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[€\s]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(parseFloat(cleaned) * 100) / 100;
}

export interface ExportLine {
  row: ReceiptRow;
  amount: number;
  receiptNumber: string;
}

// The receipt tool reads its Google Sheet export: it finds columns by these
// header names and reads Start Time as a spreadsheet serial. "How paid" and
// "Appointment ID" are extra columns it ignores.
const RECEIPT_TOOL_HEADER = [
  "Receipt Number",
  "Start Time",
  "First Name",
  "Last Name",
  "Email",
  "Type",
  "Calendar",
  "Appointment Price",
  "Paid",
  "Appointment ID",
  "How paid",
];

/** The CSV the receipt tool imports, one line per receipt. */
export function receiptToolCsv(lines: ExportLine[]): string {
  const body = lines.map(({ row, amount, receiptNumber }) =>
    [
      receiptNumber,
      row.startSerial,
      row.firstName,
      row.lastName,
      row.email,
      row.type,
      row.therapist,
      amount.toFixed(2),
      "Yes",
      row.appointmentId,
      SOURCE_LABELS[row.source],
    ]
      .map(csvCell)
      .join(","),
  );
  return [RECEIPT_TOOL_HEADER.join(","), ...body].join("\n");
}
