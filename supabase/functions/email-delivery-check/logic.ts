// The daily email delivery check's rules (see index.ts). Pure: no Deno or
// network imports, so Vitest covers it and the admin page shares the types.
//
// Five checks, each pass, warn or fail:
//   sends      every hub email and portal invite sent in the last 24 hours
//              was delivered (Resend is asked directly about any without a
//              delivery report)
//   schedules  the scheduled email jobs are on and ran when they should have
//   resend     Resend accepts a test email and delivers it (to Resend's own
//              test inbox, so nobody receives it)
//   domain     the sending domain is verified with Resend
// fail = an email didn't reach someone, or won't. warn = worth a look, but
// nothing is known to be lost.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WINDOW_HOURS = 24;
/** Sends younger than this are left for the next run: reports take a moment. */
export const SETTLE_MINUTES = 15;
/** At most this many sends without a report are looked up at Resend per run. */
export const RESEND_LOOKUP_MAX = 25;
/** pg_net keeps replies to scheduled calls for about this long. */
export const REPLY_HOURS = 6;
/** A manual run straight after another returns the latest result instead. */
export const MIN_GAP_MS = 2 * 60 * 1000;

/** The scheduled jobs that send email, by the function they call. */
export const EMAIL_JOBS = [
  "unpaid-session-reminders",
  "portal-adoption-emails",
  "checkin-emails",
  "first-session-emails",
  "chat-reply-emails",
] as const;
export const SENDING_DOMAIN = "notifications.fettle.ie";
/** Resend's test inbox: accepts and reports "delivered", reaches nobody. */
export const RESEND_TEST_TO = "delivered@resend.dev";
export const ADMIN_PAGE_URL = "https://my.fettle.ie/admin/email/delivery";
/**
 * Who gets an email when a scheduled run finds a problem. EMAIL_CHECK_ALERT_TO
 * (comma-separated), when set in the function's secrets, replaces it.
 */
export const DEFAULT_ALERT_TO = ["art@blackbird.marketing"];

export type CheckStatus = "pass" | "warn" | "fail";
export type CheckId = "sends" | "schedules" | "resend" | "domain";

export type Issue =
  | "refused" // Resend refused the email
  | "bounced"
  | "spam" // delivered, then marked as spam
  | "delayed" // Resend reports a delivery delay
  | "pending" // Resend still has it on its way
  | "webhook_missed" // delivered, but the report never reached the hub
  | "unknown" // no report and Resend couldn't say
  | "stuck" // a portal invite claimed but never handed to Resend
  | "job_missing"
  | "job_off"
  | "job_failed"
  | "job_missed"
  | "reply_errors"
  | "reply_timeouts"
  | "test_refused"
  | "test_not_delivered"
  | "domain_unverified"
  | "domain_missing";

export const CHECK_ORDER: CheckId[] = ["sends", "schedules", "resend", "domain"];

export interface CheckProblem {
  issue: Issue;
  count: number;
  status: CheckStatus;
  /** The email type (sends) or job name (schedules) it's about. */
  subject?: string;
}

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  /** One line for staff. */
  summary: string;
  problems: CheckProblem[];
  counts: Record<string, number>;
}

const RANK: Record<CheckStatus, number> = { pass: 0, warn: 1, fail: 2 };
export const worst = (statuses: CheckStatus[]): CheckStatus =>
  statuses.reduce<CheckStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), "pass");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// sends
// ---------------------------------------------------------------------------

/** One send from hub_email_sends or email_sends, reduced to what matters here. */
export interface SendRow {
  type: string;
  /** refused: Resend said no. stuck: claimed, never handed to Resend. */
  state: "sent" | "refused" | "stuck";
  delivered: boolean;
  bounced: boolean;
  complained: boolean;
  resendId: string | null;
}

/** Sends with no delivery outcome yet: the ones to ask Resend about. */
export function needsLookup(row: SendRow): boolean {
  return row.state === "sent" && !row.delivered && !row.bounced && row.resendId !== null;
}

const ISSUE_STATUS: Partial<Record<Issue, CheckStatus>> = {
  refused: "fail",
  bounced: "fail",
  stuck: "fail",
  spam: "warn",
  delayed: "warn",
  pending: "warn",
  webhook_missed: "warn",
  unknown: "warn",
};

/** What a send's outcome is, given Resend's last event when it was looked up. */
export function sendIssue(row: SendRow, lastEvent: string | null | undefined): Issue | null {
  if (row.state === "refused") return "refused";
  if (row.state === "stuck") return "stuck";
  if (row.bounced) return "bounced";
  if (row.complained) return "spam";
  if (row.delivered) return null;
  switch (lastEvent) {
    case "delivered":
    case "opened":
    case "clicked":
      return "webhook_missed";
    case "bounced":
    case "failed":
    case "canceled":
      return "bounced";
    case "complained":
      return "spam";
    case "delivery_delayed":
      return "delayed";
    case "sent":
    case "queued":
    case "scheduled":
      return "pending";
    default:
      return "unknown";
  }
}

const SEND_PHRASES: Partial<Record<Issue, (n: number) => string>> = {
  refused: (n) => `${plural(n, "email")} refused by Resend`,
  bounced: (n) => `${plural(n, "email")} bounced`,
  stuck: (n) => `${plural(n, "portal invite")} never sent`,
  spam: (n) => `${n} marked as spam`,
  delayed: (n) => `${n} delayed`,
  pending: (n) => `${n} still on the way`,
  webhook_missed: (n) => `${n} delivered without a report reaching the hub`,
  unknown: (n) => `${n} with no report yet`,
};

/** The sends check. `lastEvents` holds Resend's answer per looked-up id (null if it couldn't say). */
export function checkSends(rows: SendRow[], lastEvents: Map<string, string | null>): CheckResult {
  const byKey = new Map<string, CheckProblem>();
  const totals = new Map<Issue, number>();
  let delivered = 0;
  for (const row of rows) {
    const issue = sendIssue(row, row.resendId ? lastEvents.get(row.resendId) : undefined);
    if (issue === null || issue === "spam" || issue === "webhook_missed") delivered++;
    if (issue === null) continue;
    totals.set(issue, (totals.get(issue) ?? 0) + 1);
    const key = `${row.type}|${issue}`;
    const problem = byKey.get(key) ?? { issue, count: 0, status: ISSUE_STATUS[issue] ?? "warn", subject: row.type };
    problem.count++;
    byKey.set(key, problem);
  }
  const problems = [...byKey.values()].sort((a, b) => RANK[b.status] - RANK[a.status] || b.count - a.count);
  const status = worst(problems.map((p) => p.status));
  const sent = rows.length;
  const notes = [...totals.entries()]
    .sort(([a], [b]) => RANK[ISSUE_STATUS[b] ?? "warn"] - RANK[ISSUE_STATUS[a] ?? "warn"])
    .map(([issue, n]) => SEND_PHRASES[issue]?.(n) ?? `${n} ${issue}`);
  const summary =
    sent === 0
      ? "No hub emails went out in the last 24 hours."
      : problems.length === 0
        ? `All ${plural(sent, "email")} sent in the last 24 hours were delivered.`
        : `${delivered} of ${plural(sent, "email")} delivered: ${notes.join(", ")}.`;
  return { id: "sends", status, summary, problems, counts: { sent, delivered } };
}

// ---------------------------------------------------------------------------
// schedules
// ---------------------------------------------------------------------------

export interface ScheduledJob {
  jobname: string;
  schedule: string;
  active: boolean;
  functionName: string | null;
  runs: number;
  failedRuns: number;
}

export interface ReplyTotals {
  replies: number;
  errors: number;
  timedOut: number;
}

/** Whether a 5-field cron expression fires at this minute (UTC, as pg_cron). */
export function cronMatches(expression: string, at: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minute, hour, dom, month, dow] = fields;
  const day = at.getUTCDay();
  const minuteOk = fieldMatches(minute, at.getUTCMinutes(), 0, 59);
  const hourOk = fieldMatches(hour, at.getUTCHours(), 0, 23);
  const monthOk = fieldMatches(month, at.getUTCMonth() + 1, 1, 12);
  const domOk = fieldMatches(dom, at.getUTCDate(), 1, 31);
  const dowOk = fieldMatches(dow, day, 0, 7) || (day === 0 && fieldMatches(dow, 7, 0, 7));
  // Standard cron: when both day fields are restricted, either may match.
  const dayOk = dom !== "*" && dow !== "*" ? domOk || dowOk : domOk && dowOk;
  return minuteOk && hourOk && monthOk && dayOk;
}

function fieldMatches(field: string, value: number, min: number, max: number): boolean {
  return field.split(",").some((part) => {
    const [range, stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return false;
    let low: number;
    let high: number;
    if (range === "*") {
      low = min;
      high = max;
    } else if (range.includes("-")) {
      [low, high] = range.split("-").map(Number);
    } else {
      low = Number(range);
      high = stepText === undefined ? low : max;
    }
    if (!Number.isInteger(low) || !Number.isInteger(high)) return false;
    return value >= low && value <= high && (value - low) % step === 0;
  });
}

/** Whether the schedule fires at least once in [fromMs, toMs). */
export function cronFiresBetween(expression: string, fromMs: number, toMs: number): boolean {
  const start = Math.ceil(fromMs / 60_000) * 60_000;
  for (let t = start; t < toMs; t += 60_000) {
    if (cronMatches(expression, new Date(t))) return true;
  }
  return false;
}

/**
 * The schedules check, for runs since `sinceMs`. A job counts as missed when
 * its schedule fired before the last couple of minutes and it has no run.
 */
export function checkSchedules(
  jobs: ScheduledJob[],
  replies: ReplyTotals | null,
  sinceMs: number,
  nowMs: number,
): CheckResult {
  const problems: CheckProblem[] = [];
  let runs = 0;
  for (const name of EMAIL_JOBS) {
    const job = jobs.find((j) => j.functionName === name);
    if (!job) {
      problems.push({ issue: "job_missing", count: 1, status: "fail", subject: name });
      continue;
    }
    runs += job.runs;
    if (!job.active) {
      problems.push({ issue: "job_off", count: 1, status: "fail", subject: job.jobname });
      continue;
    }
    if (job.failedRuns > 0) problems.push({ issue: "job_failed", count: job.failedRuns, status: "fail", subject: job.jobname });
    if (job.runs === 0 && cronFiresBetween(job.schedule, sinceMs, nowMs - 2 * 60_000)) {
      problems.push({ issue: "job_missed", count: 1, status: "fail", subject: job.jobname });
    }
  }
  if (replies && replies.errors > 0) problems.push({ issue: "reply_errors", count: replies.errors, status: "warn" });
  if (replies && replies.timedOut > 0) problems.push({ issue: "reply_timeouts", count: replies.timedOut, status: "warn" });

  const status = worst(problems.map((p) => p.status));
  const failing = problems.filter((p) => p.status === "fail");
  const summary =
    failing.length > 0
      ? `${plural(new Set(failing.map((p) => p.subject)).size, "email job")} didn't run as planned.`
      : problems.length > 0
        ? "The email jobs ran, but some of their calls got an error reply or no reply, so some emails may not have gone out."
        : `All ${EMAIL_JOBS.length} email jobs are on and ran when planned (${plural(runs, "run")} in 24 hours).`;
  return {
    id: "schedules",
    status,
    summary,
    problems,
    counts: { jobs: EMAIL_JOBS.length, runs, replies: replies?.replies ?? 0 },
  };
}

// ---------------------------------------------------------------------------
// resend + domain
// ---------------------------------------------------------------------------

export interface TestSend {
  /** RESEND_API_KEY isn't set for this function. */
  keyMissing?: boolean;
  accepted: boolean;
  /** Resend's HTTP status for the send (0: unreachable). */
  httpStatus: number;
  /** Resend's last event for the test email after waiting, or null. */
  lastEvent: string | null;
}

export function checkTestSend(test: TestSend): CheckResult {
  if (test.keyMissing) {
    return {
      id: "resend",
      status: "fail",
      summary: "The check can't reach Resend: its key isn't set for this function.",
      problems: [{ issue: "test_refused", count: 1, status: "fail" }],
      counts: { httpStatus: 0 },
    };
  }
  if (!test.accepted) {
    return {
      id: "resend",
      status: "fail",
      summary:
        test.httpStatus === 0
          ? "Resend couldn't be reached, so emails may not be going out."
          : `Resend refused a test email (${test.httpStatus}), so emails may not be going out.`,
      problems: [{ issue: "test_refused", count: 1, status: "fail" }],
      counts: { httpStatus: test.httpStatus },
    };
  }
  if (test.lastEvent === "delivered") {
    return { id: "resend", status: "pass", summary: "Resend accepted and delivered a test email.", problems: [], counts: {} };
  }
  return {
    id: "resend",
    status: "warn",
    summary: "Resend accepted a test email but hadn't reported it delivered after a short wait.",
    problems: [{ issue: "test_not_delivered", count: 1, status: "warn" }],
    counts: {},
  };
}

export interface DomainState {
  /** False when the API key can't read domain settings (send-only key). */
  checked: boolean;
  /** Resend's status for SENDING_DOMAIN, or null when it isn't on the account. */
  status: string | null;
}

export function checkDomain(domain: DomainState): CheckResult {
  if (!domain.checked) {
    return {
      id: "domain",
      status: "pass",
      summary: `Not checked: the Resend key can only send. The test email shows ${SENDING_DOMAIN} can send.`,
      problems: [],
      counts: { checked: 0 },
    };
  }
  if (domain.status === "verified") {
    return { id: "domain", status: "pass", summary: `${SENDING_DOMAIN} is verified with Resend.`, problems: [], counts: { checked: 1 } };
  }
  if (domain.status === null) {
    return {
      id: "domain",
      status: "fail",
      summary: `${SENDING_DOMAIN} isn't set up in Resend.`,
      problems: [{ issue: "domain_missing", count: 1, status: "fail" }],
      counts: { checked: 1 },
    };
  }
  return {
    id: "domain",
    status: "fail",
    summary: `${SENDING_DOMAIN} isn't verified with Resend (it says "${domain.status.replace(/[^a-z_ ]/gi, "")}"), so emails may bounce or land in spam.`,
    problems: [{ issue: "domain_unverified", count: 1, status: "fail" }],
    counts: { checked: 1 },
  };
}

/** A check whose data couldn't be read: worth a look, nothing known lost. */
export function unreadable(id: CheckId, what: string): CheckResult {
  return {
    id,
    status: "warn",
    summary: `Couldn't read ${what} this time, so this part wasn't checked.`,
    problems: [{ issue: "unknown", count: 1, status: "warn" }],
    counts: {},
  };
}

// ---------------------------------------------------------------------------
// the run
// ---------------------------------------------------------------------------

export interface CheckRun {
  status: CheckStatus;
  checks: CheckResult[];
}

export function runResult(checks: CheckResult[]): CheckRun {
  return { status: worst(checks.map((c) => c.status)), checks };
}

/** The sends window for a run at `nowMs`: the 24 hours before the settle time. */
export function sendsWindow(nowMs: number): { from: number; to: number } {
  const to = nowMs - SETTLE_MINUTES * 60_000;
  return { from: to - WINDOW_HOURS * 60 * 60 * 1000, to };
}

/** Alert recipients from EMAIL_CHECK_ALERT_TO (comma-separated); empty means no alert. */
export function alertRecipients(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}

/** portal invites are logged by campaign; the catalogue knows them by these ids. */
export function inviteType(campaign: string): string {
  return campaign === "new_enquiries" ? "portal_invite_enquiries" : "portal_invite_clients";
}
