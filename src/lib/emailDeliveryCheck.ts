// Admin > Email > Delivery check: reading the saved runs of the daily email
// delivery check (supabase/functions/email-delivery-check, rules in its
// logic.ts) and the words the page shows for them.

import {
  CHECK_ORDER,
  DEFAULT_ALERT_TO,
  type CheckId,
  type CheckProblem,
  type CheckResult,
  type CheckStatus,
  type Issue,
} from "../../supabase/functions/email-delivery-check/logic.ts";
import { findHubEmail } from "./hubEmails";

export type { CheckId, CheckProblem, CheckResult, CheckStatus };

/** Who the check emails when a scheduled run finds a problem. */
export const ALERT_RECIPIENTS: readonly string[] = DEFAULT_ALERT_TO;

export interface DeliveryCheckRun {
  id: string;
  ranAt: string;
  trigger: "schedule" | "manual";
  status: CheckStatus;
  windowFrom: string;
  windowTo: string;
  checks: CheckResult[];
  alerted: boolean;
}

const STATUSES = new Set<CheckStatus>(["pass", "warn", "fail"]);
const isStatus = (value: unknown): value is CheckStatus => STATUSES.has(value as CheckStatus);

function parseCheck(value: unknown): CheckResult | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!CHECK_ORDER.includes(v.id as CheckId) || !isStatus(v.status) || typeof v.summary !== "string") return null;
  const problems = Array.isArray(v.problems)
    ? v.problems.filter(
        (p): p is CheckProblem =>
          !!p && typeof p === "object" && typeof (p as CheckProblem).issue === "string" && isStatus((p as CheckProblem).status),
      )
    : [];
  const counts: Record<string, number> = {};
  if (v.counts && typeof v.counts === "object") {
    for (const [key, n] of Object.entries(v.counts as Record<string, unknown>)) {
      if (typeof n === "number" && Number.isFinite(n)) counts[key] = n;
    }
  }
  return { id: v.id as CheckId, status: v.status, summary: v.summary, problems, counts };
}

/** A row of email_delivery_checks, or null if it isn't one. Checks come back in the page's order. */
export function parseDeliveryCheck(row: Record<string, unknown>): DeliveryCheckRun | null {
  if (typeof row.id !== "string" || typeof row.ran_at !== "string" || !isStatus(row.status)) return null;
  const checks = (Array.isArray(row.checks) ? row.checks : [])
    .map(parseCheck)
    .filter((c): c is CheckResult => c !== null)
    .sort((a, b) => CHECK_ORDER.indexOf(a.id) - CHECK_ORDER.indexOf(b.id));
  return {
    id: row.id,
    ranAt: row.ran_at,
    trigger: row.trigger === "manual" ? "manual" : "schedule",
    status: row.status,
    windowFrom: String(row.window_from ?? ""),
    windowTo: String(row.window_to ?? ""),
    checks,
    alerted: row.alerted === true,
  };
}

export const CHECK_LABELS: Record<CheckId, { title: string; what: string }> = {
  sends: {
    title: "Emails sent",
    what: "Every hub email and portal invite sent in the 24 hours before the check, and whether it was delivered.",
  },
  schedules: {
    title: "Email jobs",
    what: "The scheduled jobs that send payment reminders, portal invites, check-ins and chat replies: on, run when planned, good replies.",
  },
  resend: {
    title: "Test email",
    what: "A test email to Resend's own test inbox (nobody receives it), to show Resend is sending.",
  },
  domain: {
    title: "Sending domain",
    what: "notifications.fettle.ie, the address the hub sends from, is verified with Resend.",
  },
};

export const STATUS_LABELS: Record<CheckStatus, string> = {
  pass: "All good",
  warn: "Worth a look",
  fail: "Problem found",
};

const JOB_NAMES: Record<string, string> = {
  "unpaid-session-reminders": "Payment reminders",
  "portal-adoption-emails": "Portal invites",
  "checkin-emails": "Day-7 check-ins",
  "chat-reply-emails": "Chat reply emails",
};

function subjectName(subject: string | undefined): string {
  if (!subject) return "";
  return findHubEmail(subject)?.name ?? JOB_NAMES[subject] ?? subject;
}

const ISSUE_TEXT: Partial<Record<Issue, (n: number) => string>> = {
  refused: (n) => `${n} refused by Resend`,
  bounced: (n) => `${n} bounced`,
  stuck: (n) => `${n} never sent`,
  spam: (n) => `${n} marked as spam`,
  delayed: (n) => `${n} delayed`,
  pending: (n) => `${n} still on the way`,
  webhook_missed: (n) => `${n} delivered, but the report didn't reach the hub`,
  unknown: (n) => `${n} with no delivery report`,
  job_off: () => "switched off",
  job_failed: (n) => `${n} ${n === 1 ? "run" : "runs"} failed`,
  job_missed: () => "didn't run when planned",
  job_missing: () => "isn't scheduled",
  reply_errors: (n) => `${n} ${n === 1 ? "call" : "calls"} got an error reply`,
  reply_timeouts: (n) => `${n} ${n === 1 ? "call" : "calls"} got no reply in time`,
};

/** What to do about each kind of problem. */
export const ISSUE_ADVICE: Partial<Record<Issue, string>> = {
  bounced: "The address can't take email. Check it with the person; Resend won't try it again.",
  refused: "Resend said no when it was sent, usually a setting or a limit. Tell the developer.",
  stuck: "Reserved but never handed to Resend. Tell the developer.",
  spam: "The person marked it as spam in their inbox.",
  delayed: "Resend is still trying. This usually clears by itself; check the next result.",
  pending: "Still on its way. Check the next result.",
  webhook_missed: "Nothing for the person to do: it arrived. The figures on Hub emails miss it. Tell the developer if it keeps happening.",
  unknown: "No report yet. Check the next result.",
  job_off: "Emails from this job aren't going out. Tell the developer.",
  job_failed: "Emails from this job may not have gone out. Tell the developer.",
  job_missed: "Emails from this job may not have gone out. Tell the developer.",
  job_missing: "Emails from this job aren't going out. Tell the developer.",
  reply_errors: "Some emails from these jobs may not have gone out. Tell the developer if it happens again.",
  reply_timeouts: "Some emails from these jobs may not have gone out. Tell the developer if it happens again.",
};

/** One line per problem, such as "Payment reminder: 2 bounced". Empty for checks whose summary says it all. */
export function problemLine(problem: CheckProblem): string | null {
  const text = ISSUE_TEXT[problem.issue]?.(problem.count);
  if (!text || !problem.subject) {
    return problem.issue === "reply_errors" || problem.issue === "reply_timeouts" ? text ?? null : null;
  }
  return `${subjectName(problem.subject)}: ${text}`;
}

/** Sent and delivered from a run's sends check, when it has one. */
export function sendFigures(run: DeliveryCheckRun): { sent: number; delivered: number } | null {
  const sends = run.checks.find((c) => c.id === "sends");
  if (!sends || sends.counts.sent === undefined) return null;
  return { sent: sends.counts.sent, delivered: sends.counts.delivered ?? 0 };
}

/** The checks that didn't pass, by title, for the history table. */
export function failingChecks(run: DeliveryCheckRun): string[] {
  return run.checks.filter((c) => c.status !== "pass").map((c) => CHECK_LABELS[c.id].title);
}
