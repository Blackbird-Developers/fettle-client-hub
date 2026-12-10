// Front-end helpers for the admin Overview's "Churn" tab: the admin-analytics
// queries, labels and the client list's filters and CSV. The numbers come
// from supabase/functions/admin-analytics/churn.ts.

import {
  type ChurnParams,
  type ChurnReason,
  type ChurnReport,
  type ChurnService,
  type ChurnStatus,
} from "../../supabase/functions/admin-analytics/churn.ts";
import type { DateRange } from "../../supabase/functions/admin-analytics/logic.ts";
import { type BoardComparison, comparisonQuery } from "./adminAnalytics";

export type ChurnResponse = ChurnReport & {
  generatedAt: string;
  data: { lastRefreshedAt: string; historyComplete: boolean; historyFrom: string | null; reasonsAvailable: boolean };
  params: ChurnParams;
};

/** An admin-analytics deployed before this tab answers action=churn with the other boards' numbers. */
export function isChurnResponse(value: unknown): value is ChurnResponse {
  const v = value as Partial<ChurnResponse> | null;
  return !!v && Array.isArray(v.byTherapist) && Array.isArray(v.series) && !!v.totals?.byStage;
}

export interface ChurnCustomer {
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  lastSessionAt: string;
  sessionType: string | null;
  service: ChurnService;
  calendarId: number | null;
  therapist: string | null;
  sessionNumber: number;
  status: Extract<ChurnStatus, "churned" | "paused">;
  churnedOn: string | null;
  reasons: ChurnReason[];
  nextSessionAt: string | null;
}

export interface ChurnCustomersResponse {
  generatedAt: string;
  range: DateRange;
  customers: ChurnCustomer[];
}

export function churnQuery(range: DateRange, compare: BoardComparison): string {
  const search = new URLSearchParams({ action: "churn", from: range.from, to: range.to });
  if (compare) Object.entries(comparisonQuery(compare)).forEach(([k, v]) => search.set(k, v));
  else search.set("compare", "off");
  return search.toString();
}

export function churnCustomersQuery(range: DateRange): string {
  return new URLSearchParams({ action: "churn-customers", from: range.from, to: range.to, compare: "off" }).toString();
}

export const SERVICE_LABELS: Record<ChurnService, string> = {
  individual: "Individual",
  couples: "Couples",
  youth: "Youth",
};

export const REASON_LABELS: Record<ChurnReason, string> = {
  no_reason: "No reason recorded",
  price: "Price",
  timing: "Timing",
  not_interested: "No longer interested",
  other: "Other",
  continue_later: "Continue later (date passed)",
  no_answer: "No answer",
  marked_booked: "Marked booked, no session found",
};

/** What the client list shows: everyone who churned, or one slice of them. */
export type ChurnListFilter =
  | { kind: "all" }
  | { kind: "paused" }
  | { kind: "stage"; stage: "first" | "later" }
  | { kind: "service"; service: ChurnService }
  | { kind: "therapist"; calendarId: number | null; therapist: string }
  | { kind: "reason"; reason: ChurnReason };

export function churnListTitle(filter: ChurnListFilter): string {
  switch (filter.kind) {
    case "all":
      return "Clients who churned";
    case "paused":
      return "Continue later, follow-up date still to come";
    case "stage":
      return filter.stage === "first" ? "Churned after their first session" : "Churned after two or more sessions";
    case "service":
      return `${SERVICE_LABELS[filter.service]} clients who churned`;
    case "therapist":
      return `${filter.therapist}: clients who left Fettle`;
    case "reason":
      return `Churned: ${REASON_LABELS[filter.reason]}`;
  }
}

export function filterChurnCustomers(customers: ChurnCustomer[], filter: ChurnListFilter): ChurnCustomer[] {
  if (filter.kind === "paused") return customers.filter((c) => c.status === "paused");
  const churned = customers.filter((c) => c.status === "churned");
  switch (filter.kind) {
    case "all":
      return churned;
    case "stage":
      return churned.filter((c) => (filter.stage === "first" ? c.sessionNumber === 1 : c.sessionNumber > 1));
    case "service":
      return churned.filter((c) => c.service === filter.service);
    case "therapist":
      return churned.filter((c) => c.calendarId === filter.calendarId);
    case "reason":
      return churned.filter((c) => c.reasons.includes(filter.reason));
  }
}

// Cells that start with these could run as formulas in a spreadsheet; a
// leading apostrophe keeps them as text.
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function churnCustomersCsv(customers: ChurnCustomer[]): string {
  const header = ["Name", "Email", "Phone", "Last session", "Service", "Therapist", "Sessions", "Churned on", "Reason", "Next session"];
  const rows = customers.map((c) =>
    [
      c.name,
      c.email,
      c.phone,
      c.lastSessionAt.slice(0, 10),
      SERVICE_LABELS[c.service],
      c.therapist,
      c.sessionNumber,
      c.churnedOn,
      c.reasons.map((r) => REASON_LABELS[r]).join("; ") || null,
      c.nextSessionAt?.slice(0, 10) ?? null,
    ]
      .map(csvCell)
      .join(",")
  );
  return [header.join(","), ...rows].join("\n");
}
