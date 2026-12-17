import { describe, expect, it } from "vitest";
import {
  failingChecks,
  parseDeliveryCheck,
  problemLine,
  sendFigures,
} from "./emailDeliveryCheck";

// Made-up run, shaped like a row of email_delivery_checks.
const row = (over: Record<string, unknown> = {}) => ({
  id: "1b2c",
  ran_at: "2026-12-17T10:30:05Z",
  trigger: "schedule",
  status: "fail",
  window_from: "2026-12-16T10:15:00Z",
  window_to: "2026-12-17T10:15:00Z",
  alerted: false,
  checks: [
    { id: "domain", status: "pass", summary: "notifications.fettle.ie is verified with Resend.", problems: [], counts: { checked: 1 } },
    {
      id: "sends",
      status: "fail",
      summary: "40 of 42 emails delivered: 2 emails bounced.",
      problems: [{ issue: "bounced", count: 2, status: "fail", subject: "payment_reminder" }],
      counts: { sent: 42, delivered: 40, lookedUp: 2, notLookedUp: 0 },
    },
    { id: "nonsense", status: "pass", summary: "x" },
    { id: "schedules", status: "warn", summary: "s", problems: [{ issue: "reply_errors", count: 1, status: "warn" }], counts: {} },
  ],
  ...over,
});

describe("parseDeliveryCheck", () => {
  it("reads a row, drops unknown checks and puts them in the page's order", () => {
    const run = parseDeliveryCheck(row());
    expect(run).not.toBeNull();
    expect(run!.checks.map((c) => c.id)).toEqual(["sends", "schedules", "domain"]);
    expect(run!.status).toBe("fail");
    expect(run!.trigger).toBe("schedule");
  });

  it("refuses rows that aren't runs", () => {
    expect(parseDeliveryCheck({ id: 1 })).toBeNull();
    expect(parseDeliveryCheck(row({ status: "great" }))).toBeNull();
  });
});

describe("problemLine", () => {
  it("names the email or job", () => {
    expect(problemLine({ issue: "bounced", count: 2, status: "fail", subject: "payment_reminder" })).toMatch(/: 2 bounced$/);
    expect(problemLine({ issue: "job_missed", count: 1, status: "fail", subject: "checkin-emails" })).toBe(
      "Day-7 check-ins: didn't run when planned",
    );
    expect(problemLine({ issue: "reply_errors", count: 3, status: "warn" })).toBe("3 calls got an error reply");
  });

  it("leaves problems the summary already explains", () => {
    expect(problemLine({ issue: "test_refused", count: 1, status: "fail" })).toBeNull();
    expect(problemLine({ issue: "unknown", count: 1, status: "warn" })).toBeNull();
  });
});

describe("sendFigures and failingChecks", () => {
  it("read the sends counts and the checks that didn't pass", () => {
    const run = parseDeliveryCheck(row())!;
    expect(sendFigures(run)).toEqual({ sent: 42, delivered: 40 });
    expect(failingChecks(run)).toEqual(["Emails sent", "Email jobs"]);
  });
});
