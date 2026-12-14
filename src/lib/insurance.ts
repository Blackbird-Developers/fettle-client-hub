// Members' health insurance: what they told us, how it's saved, and how the
// hub describes it. The insurer and plan list is shared with the edge
// functions and, next, the fettle.ie calculator.
import {
  type InsurerId,
  type Plan,
  benefitText,
  coverFor,
  findPlan,
  insurerById,
  isInsurerId,
  recognisesAccreditation,
} from "../../supabase/functions/_shared/insurance.ts";

export * from "../../supabase/functions/_shared/insurance.ts";

export type InsuranceSource = "profile" | "dashboard" | "booking" | "calculator";

/** A member's answer. insurer "none" = no health insurance. */
export interface InsuranceAnswer {
  insurer: InsurerId;
  /** The insurer's name when insurer is "other". */
  insurerOther: string | null;
  planName: string | null;
  /** Picked from our plan list (true) or typed (false). */
  planListed: boolean;
  mainPolicyHolder: boolean | null;
  /** 1 = January. */
  renewalMonth: number | null;
  updatedAt?: string;
}

export interface ClientInsuranceRow {
  user_id: string;
  insurer: string;
  insurer_other: string | null;
  plan_name: string | null;
  plan_listed: boolean;
  main_policy_holder: boolean | null;
  renewal_month: number | null;
  source: string;
  updated_at?: string;
}

/** A saved row as an answer, or null when it can't be read. */
/**
 * The answer a link from the fettle.ie insurance calculator carries
 * (/profile?insurer=laya&plan=Prime), for members who haven't told us yet.
 * null when the link has no insurer we know.
 */
export function answerFromCalculatorLink(search: string): InsuranceAnswer | null {
  const params = new URLSearchParams(search);
  const insurer = params.get("insurer");
  if (!isInsurerId(insurer) || insurer === "none") return null;
  const plan = findPlan(insurer, params.get("plan"));
  return {
    insurer,
    insurerOther: null,
    planName: plan?.name ?? null,
    planListed: !!plan,
    mainPolicyHolder: null,
    renewalMonth: null,
  };
}

export function answerFromRow(row: Partial<ClientInsuranceRow> | null | undefined): InsuranceAnswer | null {
  if (!row || !isInsurerId(row.insurer)) return null;
  return {
    insurer: row.insurer,
    insurerOther: row.insurer_other ?? null,
    planName: row.plan_name ?? null,
    planListed: !!row.plan_listed,
    mainPolicyHolder: typeof row.main_policy_holder === "boolean" ? row.main_policy_holder : null,
    renewalMonth: typeof row.renewal_month === "number" ? row.renewal_month : null,
    updatedAt: row.updated_at,
  };
}

const clean = (value: string | null | undefined, max: number): string | null => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return text || null;
};

/**
 * The row to save for an answer: tidies the text, keeps only what fits the
 * insurer ("none" saves nothing else), and works out whether the plan is one
 * of ours, using our spelling of its name.
 */
export function rowFromAnswer(answer: InsuranceAnswer, userId: string, source: InsuranceSource): ClientInsuranceRow {
  if (answer.insurer === "none") {
    return {
      user_id: userId,
      insurer: "none",
      insurer_other: null,
      plan_name: null,
      plan_listed: false,
      main_policy_holder: null,
      renewal_month: null,
      source,
    };
  }
  const typed = clean(answer.planName, 120);
  const listed = findPlan(answer.insurer, typed);
  const month = answer.renewalMonth;
  return {
    user_id: userId,
    insurer: answer.insurer,
    insurer_other: answer.insurer === "other" ? clean(answer.insurerOther, 80) : null,
    plan_name: listed ? listed.name : typed,
    plan_listed: !!listed,
    main_policy_holder: answer.mainPolicyHolder,
    renewal_month: month && month >= 1 && month <= 12 ? Math.trunc(month) : null,
    source,
  };
}

/** "Laya", "Acme Health" (typed), "Another insurer". */
export function insurerName(insurer: string | null | undefined, insurerOther?: string | null, short = true): string {
  if (insurer === "other" && insurerOther) return insurerOther;
  const found = insurerById(insurer);
  if (!found) return "Unknown";
  return short && found.id !== "other" ? found.short : found.name;
}

/** The plan we hold cover details for, or null. */
export function planOf(answer: InsuranceAnswer | null): Plan | null {
  if (!answer || !answer.planListed) return null;
  return findPlan(answer.insurer, answer.planName);
}

/** "Laya Prime pays back up to €40 a session, 20 sessions a year.", or null when we don't hold the plan. */
export function coverSentence(answer: InsuranceAnswer | null): string | null {
  const plan = planOf(answer);
  if (!answer || !plan) return null;
  const cover = coverFor(plan);
  const who = `${insurerName(answer.insurer)} ${plan.name}`;
  if (cover === false) return `${who} doesn't list cover for therapy sessions.`;
  if (!cover) return null;
  return `${who} pays back ${benefitText(cover)}.`;
}

// ---- The dashboard question: "Not now" hides it for a while ----
// Kept on the member's profile (every device) and in this browser (in case
// the profile can't be read or saved).

export const PROMPT_SNOOZE_DAYS = 30;
const snoozeKey = (userId: string) => `fettle:insurance-prompt-snoozed:${userId}`;

export function isPromptSnoozed(userId: string, now = Date.now(), storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  const until = Number(storage?.getItem(snoozeKey(userId)) ?? 0);
  return Number.isFinite(until) && until > now;
}

export function snoozePrompt(userId: string, now = Date.now(), storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(snoozeKey(userId), String(now + PROMPT_SNOOZE_DAYS * 24 * 60 * 60 * 1000));
  } catch {
    // Private browsing: it just asks again next visit.
  }
}

/** "Not now" pressed at `now`: when the question may show again, for the member's profile. */
export function promptSnoozedUntil(now = Date.now()): string {
  return new Date(now + PROMPT_SNOOZE_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Whether a snooze kept on the member's profile is still running. */
export function isSnoozedUntil(until: string | null | undefined, now = Date.now()): boolean {
  if (!until) return false;
  const at = Date.parse(until);
  return Number.isFinite(at) && at > now;
}

// ---- After booking: one tap, the plan goes in the profile ----

export const AFTER_BOOKING_INSURERS: { id: InsurerId; label: string }[] = [
  { id: "laya", label: "Laya" },
  { id: "vhi", label: "Vhi" },
  { id: "irish_life", label: "Irish Life" },
  { id: "other", label: "Another insurer" },
  { id: "none", label: "No insurance" },
];

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

// ---- Admin > Insurance ----

export interface AdminInsuranceRow {
  email: string;
  name: string;
  insurer: InsurerId;
  insurerOther: string | null;
  planName: string | null;
  planListed: boolean;
  mainPolicyHolder: boolean | null;
  renewalMonth: number | null;
  /** When they last told us (ms). */
  updatedAt: number | null;
  source: string;
  /** Their latest therapy booking (not cancelled), past or upcoming. */
  calendarId: number | null;
  therapist: string | null;
  lastSession: number | null;
}

/** admin_client_insurance() rows (see the migration for the order). */
export function parseAdminInsuranceRows(raw: unknown): AdminInsuranceRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: AdminInsuranceRow[] = [];
  for (const item of raw) {
    if (!Array.isArray(item)) continue;
    const [email, first, last, insurer, other, plan, listed, holder, month, updated, source, calendarId, calendar, lastMs] = item;
    if (!isInsurerId(insurer)) continue;
    const name = [first, last].filter((v) => typeof v === "string" && v.trim()).join(" ").trim();
    rows.push({
      email: typeof email === "string" ? email : "",
      name,
      insurer,
      insurerOther: typeof other === "string" ? other : null,
      planName: typeof plan === "string" ? plan : null,
      planListed: listed === true,
      mainPolicyHolder: typeof holder === "boolean" ? holder : null,
      renewalMonth: typeof month === "number" ? month : null,
      updatedAt: typeof updated === "number" ? updated : null,
      source: typeof source === "string" ? source : "",
      calendarId: typeof calendarId === "number" ? calendarId : null,
      therapist: typeof calendar === "string" && calendar.trim() ? calendar.trim() : null,
      lastSession: typeof lastMs === "number" ? lastMs : null,
    });
  }
  return rows;
}

export type Recognition = "yes" | "no" | "unknown" | "no-therapist" | "no-insurance";

/**
 * Whether the member's insurer refunds their latest therapist, from the
 * therapist's accreditation on file. accreditationByCalendar maps an Acuity
 * calendar id to the therapist table's Accreditation value.
 */
export function recognitionFor(row: AdminInsuranceRow, accreditationByCalendar: ReadonlyMap<number, string | null>): Recognition {
  if (row.insurer === "none") return "no-insurance";
  if (row.calendarId === null) return "no-therapist";
  const result = recognisesAccreditation(row.insurer, accreditationByCalendar.get(row.calendarId) ?? null);
  return result === null ? "unknown" : result ? "yes" : "no";
}

/** Members per insurer, biggest first, "No health insurance" last. */
export function countByInsurer(rows: AdminInsuranceRow[]): { insurer: InsurerId; count: number }[] {
  const counts = new Map<InsurerId, number>();
  for (const row of rows) counts.set(row.insurer, (counts.get(row.insurer) ?? 0) + 1);
  return [...counts.entries()]
    .map(([insurer, count]) => ({ insurer, count }))
    .sort((a, b) => Number(a.insurer === "none") - Number(b.insurer === "none") || b.count - a.count);
}
