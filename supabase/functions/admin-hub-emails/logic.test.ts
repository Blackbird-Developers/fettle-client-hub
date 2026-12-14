import { describe, expect, it } from "vitest";
import { recipientHash } from "../_shared/hubEmailCore.ts";
import {
  type ResendListedEmail,
  classifySubject,
  emptyTally,
  isHubSender,
  parseResendTime,
  rowsFromPage,
  statusColumns,
} from "./logic.ts";
import { alertEmail } from "../chat-visitor/logic.ts";
import { replyEmail } from "../chat-reply-emails/logic.ts";
import { creditUsedSubject } from "../_shared/bookingConfirmationEmail.ts";
import { lowCreditEmail } from "../book-with-package/templates.ts";
import { paymentReminderSubject } from "../unpaid-session-reminders/templates.ts";

const alert = (extra: Partial<Parameters<typeof alertEmail>[0]>) =>
  alertEmail({ isNew: true, visitorName: "Jamie", visitorEmail: null, pageUrl: null, body: "Hi", inboxUrl: "x", ...extra })
    .subject;

describe("classifySubject", () => {
  it("knows the wording that changes with the numbers and names", () => {
    expect(classifySubject(lowCreditEmail({ firstName: "J", packageName: "B", remainingSessions: 1 }).subject)).toBe("bundle_low");
    expect(classifySubject(lowCreditEmail({ firstName: "J", packageName: "B", remainingSessions: 2 }).subject)).toBe("bundle_low");
    expect(classifySubject(creditUsedSubject(1))).toBe("booking_confirmed_bundle");
    expect(classifySubject(creditUsedSubject(0))).toBe("booking_confirmed_bundle");
    expect(classifySubject(paymentReminderSubject(1))).toBe("payment_reminder");
    expect(classifySubject(paymentReminderSubject(3))).toBe("payment_reminder");
    expect(classifySubject(alert({}))).toBe("chat_alert");
    expect(classifySubject(alert({ offline: true }))).toBe("chat_alert");
    expect(classifySubject(alert({ isNew: false, visitorType: "existing_client", earlierChats: 2 }))).toBe("chat_alert");
    expect(
      classifySubject(replyEmail({ visitorName: null, replies: [{ body: "Hi", sender_name: null, created_at: "2026-12-14T10:00:00Z" }], chatUrl: "x", replyTo: "y" }).subject)
    ).toBe("chat_reply");
  });

  it("leaves tests and anything else alone", () => {
    expect(classifySubject("[TEST] Payment reminder for your upcoming session")).toBeNull();
    expect(classifySubject("Your December newsletter")).toBeNull();
    expect(classifySubject("")).toBeNull();
    expect(classifySubject(null)).toBeNull();
  });
});

describe("isHubSender", () => {
  it("accepts only the hub's sending domain", () => {
    expect(isHubSender("Fettle <noreply@notifications.fettle.ie>")).toBe(true);
    expect(isHubSender("noreply@notifications.fettle.ie")).toBe(true);
    expect(isHubSender("Fettle <hello@fettle.ie>")).toBe(false);
    expect(isHubSender("Other <noreply@notifications.example.com>")).toBe(false);
    expect(isHubSender(null)).toBe(false);
  });
});

describe("parseResendTime", () => {
  it("reads Resend's time format", () => {
    expect(parseResendTime("2026-12-01 09:30:12.123456+00")).toBe("2026-12-01T09:30:12.123Z");
    expect(parseResendTime("2026-12-01T09:30:12.000Z")).toBe("2026-12-01T09:30:12.000Z");
    expect(parseResendTime("not a date")).toBeNull();
    expect(parseResendTime(null)).toBeNull();
  });
});

describe("statusColumns", () => {
  const at = "2026-12-01T09:30:12.000Z";
  it("fills in every step the last status implies", () => {
    expect(statusColumns("clicked", at)).toEqual({
      status: "sent",
      delivered_at: at,
      opened_at: at,
      first_clicked_at: at,
      click_count: 1,
    });
    expect(statusColumns("opened", at)).toEqual({ status: "sent", delivered_at: at, opened_at: at });
    expect(statusColumns("bounced", at)).toEqual({ status: "sent", bounced_at: at });
    expect(statusColumns("complained", at)).toEqual({ status: "sent", delivered_at: at, complained_at: at });
    expect(statusColumns("delivery_delayed", at)).toEqual({ status: "sent" });
    expect(statusColumns("failed", at)).toEqual({ status: "failed", error: "resend_failed" });
  });
});

describe("rowsFromPage", () => {
  const email = (overrides: Partial<ResendListedEmail>): ResendListedEmail => ({
    id: "re_1",
    to: ["jamie@example.com"],
    from: "Fettle <noreply@notifications.fettle.ie>",
    created_at: "2026-12-10 09:00:00.000000+00",
    subject: "Reset Your Password - Fettle",
    last_event: "delivered",
    ...overrides,
  });
  const cutoff = Date.parse("2026-11-14T00:00:00Z");

  it("builds rows with every column set and no address or subject", async () => {
    const tally = emptyTally();
    const { rows, pastCutoff } = await rowsFromPage([email({})], cutoff, tally);
    expect(pastCutoff).toBe(false);
    expect(rows).toEqual([
      {
        email_type: "password_reset",
        resend_id: "re_1",
        source: "import",
        status: "sent",
        error: null,
        recipient_hash: await recipientHash("jamie@example.com"),
        recipient_count: 1,
        sent_at: "2026-12-10T09:00:00.000Z",
        delivered_at: "2026-12-10T09:00:00.000Z",
        opened_at: null,
        first_clicked_at: null,
        click_count: 0,
        bounced_at: null,
        complained_at: null,
      },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/@|Reset Your Password/);
    expect(tally).toEqual({ listed: 1, rows: 1, otherSenders: 0, trackedElsewhere: 0, unrecognised: 0 });
  });

  it("counts what it skips, and stops at the first email past the cutoff", async () => {
    const tally = emptyTally();
    const { rows, pastCutoff } = await rowsFromPage(
      [
        email({ id: "re_a", from: "Other <noreply@example.com>" }),
        email({ id: "re_b", subject: "Your Fettle account is waiting for you" }),
        email({ id: "re_c", subject: "Something else" }),
        email({ id: "re_d", subject: "Session moved: Individual Therapy on Friday 18 December 2026" }),
        email({ id: "re_e", created_at: "2026-11-01 09:00:00+00" }),
        email({ id: "re_f" }),
      ],
      cutoff,
      tally
    );
    expect(pastCutoff).toBe(true);
    expect(rows.map((row) => [row.resend_id, row.email_type])).toEqual([["re_d", "session_moved"]]);
    expect(tally).toEqual({ listed: 4, rows: 1, otherSenders: 1, trackedElsewhere: 1, unrecognised: 1 });
  });
});
