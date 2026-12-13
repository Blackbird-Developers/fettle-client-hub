// The admin Receipts page: labels, receipt numbers and the CSV that the Fettle
// receipt tool imports. The list itself comes from the admin-receipts function
// (rules in supabase/functions/admin-receipts/logic.ts).

import {
  type ReceiptRow,
  type ReceiptStatus,
  type ReceiptsView,
  SOURCE_LABELS,
} from "../../supabase/functions/admin-receipts/logic.ts";
import { csvCell } from "./adminChurn";

export type { ReceiptRow, ReceiptStatus };
export { SOURCE_LABELS };

export interface ReceiptsResponse extends ReceiptsView {
  notices: string[];
  diagnostics: { appointments: number; rows: number; acuityRequests: number; stripeRequests: number; durationMs: number };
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

/** Receipt numbers counting up from the first: its last digits go up, keeping leading zeros. */
export function receiptNumbers(first: string, count: number): string[] | null {
  const match = first.trim().match(/^(.*?)(\d+)$/);
  if (!match) return null;
  const [, prefix, digits] = match;
  const start = parseInt(digits, 10);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(digits.length, "0")}`);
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
