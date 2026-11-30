import { describe, expect, it } from "vitest";
import {
  MAX_REPLIES_IN_EMAIL,
  MAX_REPLY_AGE_MS,
  MAX_REPLY_CHARS,
  REMIND_AFTER_MS,
  UNSEEN_FOR_MS,
  type ConversationForEmail,
  firstName,
  needsReplyEmail,
  replyEmail,
  unseenSince,
} from "./logic.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60 * 1000;

function conversation(overrides: Partial<ConversationForEmail> = {}): ConversationForEmail {
  return {
    visitor_email: "sam@example.com",
    last_message_at: ago(10 * MIN),
    last_message_sender: "admin",
    visitor_last_read_at: ago(60 * MIN),
    visitor_notified_at: null,
    ...overrides,
  };
}

describe("needsReplyEmail", () => {
  it("emails a reply the visitor hasn't seen for 5 minutes", () => {
    expect(needsReplyEmail(conversation(), NOW)).toBe(true);
    expect(needsReplyEmail(conversation({ visitor_last_read_at: null }), NOW)).toBe(true);
  });

  it("waits until the reply has gone unseen for UNSEEN_FOR_MS", () => {
    expect(needsReplyEmail(conversation({ last_message_at: ago(UNSEEN_FOR_MS - 1000) }), NOW)).toBe(false);
    expect(needsReplyEmail(conversation({ last_message_at: ago(UNSEEN_FOR_MS) }), NOW)).toBe(true);
  });

  it("skips old replies, visitors without an email, and chats where the visitor spoke last", () => {
    expect(needsReplyEmail(conversation({ last_message_at: ago(MAX_REPLY_AGE_MS + MIN) }), NOW)).toBe(false);
    expect(needsReplyEmail(conversation({ visitor_email: null }), NOW)).toBe(false);
    expect(needsReplyEmail(conversation({ last_message_sender: "visitor" }), NOW)).toBe(false);
  });

  it("skips replies the visitor has read", () => {
    expect(needsReplyEmail(conversation({ visitor_last_read_at: ago(5 * MIN) }), NOW)).toBe(false);
  });

  it("emails once per reply, and waits REMIND_AFTER_MS when the visitor hasn't come back", () => {
    // Already emailed about this reply.
    expect(needsReplyEmail(conversation({ visitor_notified_at: ago(5 * MIN) }), NOW)).toBe(false);
    // A newer reply, but they haven't been back since the last email an hour ago.
    expect(
      needsReplyEmail(conversation({ visitor_notified_at: ago(60 * MIN), visitor_last_read_at: ago(90 * MIN) }), NOW),
    ).toBe(false);
    // …until REMIND_AFTER_MS has passed.
    expect(
      needsReplyEmail(conversation({ visitor_notified_at: ago(REMIND_AFTER_MS + MIN), visitor_last_read_at: null }), NOW),
    ).toBe(true);
    // They came back after the last email, then missed a new reply.
    expect(
      needsReplyEmail(conversation({ visitor_notified_at: ago(120 * MIN), visitor_last_read_at: ago(90 * MIN) }), NOW),
    ).toBe(true);
  });
});

describe("unseenSince", () => {
  it("is the later of the last read and the last email", () => {
    expect(unseenSince({ visitor_last_read_at: ago(60 * MIN), visitor_notified_at: ago(30 * MIN) })).toBe(ago(30 * MIN));
    expect(unseenSince({ visitor_last_read_at: ago(10 * MIN), visitor_notified_at: ago(30 * MIN) })).toBe(ago(10 * MIN));
    expect(unseenSince({ visitor_last_read_at: null, visitor_notified_at: null })).toBe("1970-01-01T00:00:00Z");
  });
});

describe("firstName", () => {
  it("takes the first word", () => {
    expect(firstName("  Lorelei Fox-Roberts ")).toBe("Lorelei");
    expect(firstName("")).toBeNull();
    expect(firstName(null)).toBeNull();
  });
});

describe("replyEmail", () => {
  const reply = (body: string, sender_name: string | null = "Alex") => ({ body, sender_name, created_at: ago(10 * MIN) });

  it("greets the visitor, names the staff member and quotes the replies", () => {
    const mail = replyEmail({
      visitorName: "Lorelei Fox-Roberts",
      replies: [reply("Hi Lorelei, yes we do.\nWould Tuesday suit?")],
      chatUrl: "https://fettle.ie/?fettle-chat=open",
      replyTo: "hello@fettle.ie",
    });
    expect(mail.subject).toBe("Alex from Fettle replied to your message");
    expect(mail.html).toContain("Hi Lorelei,");
    expect(mail.html).toContain("Would Tuesday suit?");
    expect(mail.html).toContain("https://fettle.ie/?fettle-chat=open");
    expect(mail.text).toContain("> Would Tuesday suit?");
    expect(mail.text).toContain("Continue the chat: https://fettle.ie/?fettle-chat=open");
  });

  it("falls back to generic names", () => {
    const mail = replyEmail({ visitorName: null, replies: [reply("Hello", null)], chatUrl: "x", replyTo: "y" });
    expect(mail.subject).toBe("The Fettle team replied to your message");
    expect(mail.html).toContain("Hi there,");
  });

  it("escapes what staff wrote, keeps the newest replies and cuts long ones", () => {
    const replies = [reply("first"), reply("second"), reply("<b>third</b>"), reply("x".repeat(MAX_REPLY_CHARS + 50))];
    const mail = replyEmail({ visitorName: "Sam", replies, chatUrl: "x", replyTo: "y" });
    expect(MAX_REPLIES_IN_EMAIL).toBe(3);
    expect(mail.html).not.toContain(">first<");
    expect(mail.html).toContain("&lt;b&gt;third&lt;/b&gt;");
    expect(mail.html).not.toContain("<b>third</b>");
    expect(mail.html).toContain(`${"x".repeat(MAX_REPLY_CHARS)}…`);
  });
});
