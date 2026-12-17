import { describe, expect, it } from "vitest";
import {
  alertRecipients,
  checkDomain,
  checkSchedules,
  checkSends,
  checkTestSend,
  cronFiresBetween,
  cronMatches,
  DEFAULT_ALERT_TO,
  EMAIL_JOBS,
  inviteType,
  needsLookup,
  runResult,
  type ScheduledJob,
  type SendRow,
  sendIssue,
  sendsWindow,
  unreadable,
  worst,
} from "./logic";

const send = (over: Partial<SendRow> = {}): SendRow => ({
  type: "receipt",
  state: "sent",
  delivered: true,
  bounced: false,
  complained: false,
  resendId: "re_1",
  ...over,
});

const at = (iso: string) => new Date(iso);

describe("worst", () => {
  it("picks fail over warn over pass", () => {
    expect(worst([])).toBe("pass");
    expect(worst(["pass", "warn"])).toBe("warn");
    expect(worst(["warn", "fail", "pass"])).toBe("fail");
  });
});

describe("sendIssue", () => {
  it("is nothing for a delivered email", () => {
    expect(sendIssue(send(), undefined)).toBeNull();
  });

  it("names refused, stuck, bounced and spam emails from the record", () => {
    expect(sendIssue(send({ state: "refused", delivered: false }), undefined)).toBe("refused");
    expect(sendIssue(send({ state: "stuck", delivered: false, resendId: null }), undefined)).toBe("stuck");
    expect(sendIssue(send({ bounced: true, delivered: false }), undefined)).toBe("bounced");
    expect(sendIssue(send({ complained: true }), undefined)).toBe("spam");
  });

  it("uses Resend's last event when there's no delivery report", () => {
    const pending = send({ delivered: false });
    expect(sendIssue(pending, "delivered")).toBe("webhook_missed");
    expect(sendIssue(pending, "opened")).toBe("webhook_missed");
    expect(sendIssue(pending, "bounced")).toBe("bounced");
    expect(sendIssue(pending, "failed")).toBe("bounced");
    expect(sendIssue(pending, "delivery_delayed")).toBe("delayed");
    expect(sendIssue(pending, "sent")).toBe("pending");
    expect(sendIssue(pending, null)).toBe("unknown");
    expect(sendIssue(pending, undefined)).toBe("unknown");
  });
});

describe("needsLookup", () => {
  it("is only for accepted emails with no outcome and a Resend id", () => {
    expect(needsLookup(send({ delivered: false }))).toBe(true);
    expect(needsLookup(send())).toBe(false);
    expect(needsLookup(send({ delivered: false, bounced: true }))).toBe(false);
    expect(needsLookup(send({ delivered: false, resendId: null }))).toBe(false);
    expect(needsLookup(send({ state: "refused", delivered: false }))).toBe(false);
  });
});

describe("checkSends", () => {
  it("passes when nothing went out", () => {
    const result = checkSends([], new Map());
    expect(result.status).toBe("pass");
    expect(result.summary).toBe("No hub emails went out in the last 24 hours.");
  });

  it("passes when every email was delivered", () => {
    const result = checkSends([send(), send({ type: "chat_alert" }), send()], new Map());
    expect(result).toMatchObject({ status: "pass", counts: { sent: 3, delivered: 3 }, problems: [] });
    expect(result.summary).toBe("All 3 emails sent in the last 24 hours were delivered.");
  });

  it("warns, and counts as delivered, when Resend delivered it but the report never arrived", () => {
    const rows = [send(), send({ delivered: false, resendId: "re_2" })];
    const result = checkSends(rows, new Map([["re_2", "delivered"]]));
    expect(result.status).toBe("warn");
    expect(result.counts).toEqual({ sent: 2, delivered: 2 });
    expect(result.summary).toBe("2 of 2 emails delivered: 1 delivered without a report reaching the hub.");
  });

  it("fails on a bounce or refusal, grouped by type, worst first", () => {
    const rows = [
      send(),
      send({ type: "payment_reminder", bounced: true, delivered: false }),
      send({ type: "payment_reminder", bounced: true, delivered: false }),
      send({ type: "receipt", state: "refused", delivered: false, resendId: null }),
      send({ type: "chat_reply", delivered: false, resendId: "re_9" }),
    ];
    const result = checkSends(rows, new Map([["re_9", "delivery_delayed"]]));
    expect(result.status).toBe("fail");
    expect(result.problems).toEqual([
      { issue: "bounced", count: 2, status: "fail", subject: "payment_reminder" },
      { issue: "refused", count: 1, status: "fail", subject: "receipt" },
      { issue: "delayed", count: 1, status: "warn", subject: "chat_reply" },
    ]);
    expect(result.summary).toBe("1 of 5 emails delivered: 2 emails bounced, 1 email refused by Resend, 1 delayed.");
  });

  it("fails on a portal invite claimed but never sent", () => {
    const result = checkSends([send({ type: "portal_invite_clients", state: "stuck", delivered: false, resendId: null })], new Map());
    expect(result.status).toBe("fail");
    expect(result.summary).toContain("1 portal invite never sent");
  });

  it("warns when an email without a report wasn't looked up", () => {
    const result = checkSends([send({ delivered: false, resendId: "re_5" })], new Map());
    expect(result.status).toBe("warn");
    expect(result.summary).toContain("1 with no report yet");
  });
});

describe("cronMatches", () => {
  it("matches minutes, hours and weekdays like pg_cron (UTC)", () => {
    expect(cronMatches("30 8 * * *", at("2026-12-17T08:30:00Z"))).toBe(true);
    expect(cronMatches("30 8 * * *", at("2026-12-17T08:31:00Z"))).toBe(false);
    // 17 Dec 2026 is a Thursday, 19 Dec a Saturday.
    expect(cronMatches("0 10 * * 1-5", at("2026-12-17T10:00:00Z"))).toBe(true);
    expect(cronMatches("0 10 * * 1-5", at("2026-12-19T10:00:00Z"))).toBe(false);
    expect(cronMatches("*/5 * * * *", at("2026-12-17T03:25:00Z"))).toBe(true);
    expect(cronMatches("*/5 * * * *", at("2026-12-17T03:26:00Z"))).toBe(false);
    expect(cronMatches("42 */4 * * *", at("2026-12-17T08:42:00Z"))).toBe(true);
    expect(cronMatches("42 */4 * * *", at("2026-12-17T09:42:00Z"))).toBe(false);
  });

  it("treats 0 and 7 as Sunday, and lists", () => {
    expect(cronMatches("0 9 * * 7", at("2026-12-20T09:00:00Z"))).toBe(true);
    expect(cronMatches("0 9 * * 0", at("2026-12-20T09:00:00Z"))).toBe(true);
    expect(cronMatches("0 9,17 * * *", at("2026-12-17T17:00:00Z"))).toBe(true);
  });

  it("refuses expressions it can't read", () => {
    expect(cronMatches("@daily", at("2026-12-17T00:00:00Z"))).toBe(false);
    expect(cronMatches("x 8 * * *", at("2026-12-17T08:00:00Z"))).toBe(false);
  });
});

describe("cronFiresBetween", () => {
  it("finds a firing inside the range only", () => {
    const from = Date.parse("2026-12-16T10:30:00Z");
    const to = Date.parse("2026-12-17T10:28:00Z");
    expect(cronFiresBetween("30 8 * * *", from, to)).toBe(true);
    expect(cronFiresBetween("0 10 * * 1-5", from, to)).toBe(true);
    // A weekend day has no weekday firing.
    expect(cronFiresBetween("0 10 * * 1-5", Date.parse("2026-12-19T10:30:00Z"), Date.parse("2026-12-20T10:28:00Z"))).toBe(false);
  });
});

const job = (functionName: string, over: Partial<ScheduledJob> = {}): ScheduledJob => ({
  jobname: functionName,
  schedule: "30 8 * * *",
  active: true,
  functionName,
  runs: 1,
  failedRuns: 0,
  ...over,
});

const allJobs = () => [
  job("unpaid-session-reminders"),
  job("portal-adoption-emails", { schedule: "30 8 * * 1-5" }),
  job("checkin-emails", { schedule: "0 10 * * 1-5" }),
  job("first-session-emails", { schedule: "*/30 7-20 * * *", runs: 28 }),
  job("chat-reply-emails", { schedule: "*/5 * * * *", runs: 288 }),
  job("marketing-sync", { jobname: "marketing-sync-meta", active: false, runs: 0 }),
];

describe("checkSchedules", () => {
  const since = Date.parse("2026-12-16T10:30:00Z");
  const now = Date.parse("2026-12-17T10:30:00Z");

  it("passes when every email job is on and ran, ignoring other jobs", () => {
    const result = checkSchedules(allJobs(), { replies: 70, errors: 0, timedOut: 0 }, since, now);
    expect(result.status).toBe("pass");
    expect(result.summary).toBe(`All ${EMAIL_JOBS.length} email jobs are on and ran when planned (319 runs in 24 hours).`);
  });

  it("fails when an email job is missing, off, failing or missed a run", () => {
    const jobs = allJobs().filter((j) => j.functionName !== "chat-reply-emails");
    jobs[0] = job("unpaid-session-reminders", { active: false });
    jobs[1] = job("portal-adoption-emails", { failedRuns: 1 });
    jobs[2] = job("checkin-emails", { schedule: "0 10 * * 1-5", runs: 0 });
    const result = checkSchedules(jobs, null, since, now);
    expect(result.status).toBe("fail");
    expect(result.problems.map((p) => [p.issue, p.subject])).toEqual([
      ["job_off", "unpaid-session-reminders"],
      ["job_failed", "portal-adoption-emails"],
      ["job_missed", "checkin-emails"],
      ["job_missing", "chat-reply-emails"],
    ]);
    expect(result.summary).toBe("4 email jobs didn't run as planned.");
  });

  it("doesn't count a job as missed when its schedule hasn't come round", () => {
    const jobs = allJobs();
    jobs[2] = job("checkin-emails", { schedule: "0 10 * * 1-5", runs: 0 });
    // Saturday 10:30 to Sunday 10:30: no weekday run was due.
    const result = checkSchedules(jobs, null, Date.parse("2026-12-19T10:30:00Z"), Date.parse("2026-12-20T10:30:00Z"));
    expect(result.status).toBe("pass");
  });

  it("warns on error replies and timeouts from email jobs", () => {
    const result = checkSchedules(allJobs(), { replies: 70, errors: 2, timedOut: 1 }, since, now);
    expect(result.status).toBe("warn");
    expect(result.problems).toEqual([
      { issue: "reply_errors", count: 2, status: "warn" },
      { issue: "reply_timeouts", count: 1, status: "warn" },
    ]);
  });
});

describe("checkTestSend", () => {
  it("passes when Resend delivered the test", () => {
    expect(checkTestSend({ accepted: true, httpStatus: 200, lastEvent: "delivered" }).status).toBe("pass");
  });

  it("warns when accepted but not yet delivered", () => {
    expect(checkTestSend({ accepted: true, httpStatus: 200, lastEvent: "sent" }).status).toBe("warn");
  });

  it("fails when refused, unreachable or without a key", () => {
    expect(checkTestSend({ accepted: false, httpStatus: 403, lastEvent: null })).toMatchObject({
      status: "fail",
      summary: "Resend refused a test email (403), so emails may not be going out.",
    });
    expect(checkTestSend({ accepted: false, httpStatus: 0, lastEvent: null }).summary).toContain("couldn't be reached");
    expect(checkTestSend({ keyMissing: true, accepted: false, httpStatus: 0, lastEvent: null }).summary).toContain("key isn't set");
  });
});

describe("checkDomain", () => {
  it("passes when verified, or when the key can't read domains", () => {
    expect(checkDomain({ checked: true, status: "verified" }).status).toBe("pass");
    expect(checkDomain({ checked: false, status: null })).toMatchObject({ status: "pass", counts: { checked: 0 } });
  });

  it("fails when missing or not verified", () => {
    expect(checkDomain({ checked: true, status: null }).status).toBe("fail");
    const result = checkDomain({ checked: true, status: "temporary_failure" });
    expect(result.status).toBe("fail");
    expect(result.summary).toContain('"temporary_failure"');
  });
});

describe("runResult", () => {
  it("takes the worst check", () => {
    const run = runResult([
      checkDomain({ checked: true, status: "verified" }),
      unreadable("schedules", "the scheduled jobs"),
    ]);
    expect(run.status).toBe("warn");
    expect(run.checks).toHaveLength(2);
  });
});

describe("sendsWindow", () => {
  it("covers the 24 hours before the last 15 minutes", () => {
    const now = Date.parse("2026-12-17T10:30:00Z");
    expect(sendsWindow(now)).toEqual({
      from: Date.parse("2026-12-16T10:15:00Z"),
      to: Date.parse("2026-12-17T10:15:00Z"),
    });
  });
});

describe("alertRecipients", () => {
  it("sends alerts to Art by default", () => {
    expect(alertRecipients(DEFAULT_ALERT_TO.join(","))).toEqual(["art@blackbird.marketing"]);
  });

  it("keeps valid addresses only", () => {
    expect(alertRecipients(undefined)).toEqual([]);
    expect(alertRecipients("")).toEqual([]);
    expect(alertRecipients(" Ops@Example.com , not-an-address,b@example.ie")).toEqual(["ops@example.com", "b@example.ie"]);
  });
});

describe("inviteType", () => {
  it("maps portal invite campaigns to catalogue ids", () => {
    expect(inviteType("existing_clients")).toBe("portal_invite_clients");
    expect(inviteType("new_enquiries")).toBe("portal_invite_enquiries");
  });
});
