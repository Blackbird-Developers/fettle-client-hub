import { describe, expect, it } from "vitest";
import {
  HUB_TYPE_TAG,
  RESEND_EMAILS_URL,
  failureCode,
  liveSendRow,
  postToResend,
  recipientHash,
  resendBody,
} from "./hubEmailCore.ts";

const message = {
  from: "Fettle <noreply@notifications.fettle.ie>",
  to: ["jamie@example.com"],
  subject: "Reset Your Password - Fettle",
  html: "<p>Hi</p>",
};

describe("resendBody", () => {
  it("tags the email with its hub type", () => {
    expect(resendBody("password_reset", message)).toEqual({
      from: message.from,
      to: ["jamie@example.com"],
      subject: message.subject,
      html: "<p>Hi</p>",
      tags: [{ name: HUB_TYPE_TAG, value: "password_reset" }],
    });
  });

  it("passes plain text and reply-to only when given, in Resend's spelling", () => {
    const body = resendBody("chat_reply", { ...message, to: "jamie@example.com", text: "Hi", replyTo: "hello@fettle.ie" });
    expect(body).toMatchObject({ to: ["jamie@example.com"], text: "Hi", reply_to: "hello@fettle.ie" });
    expect(body).not.toHaveProperty("replyTo");
  });

  it("passes attachments only when there are some", () => {
    const attachments = [{ filename: "FE6016T_Sam_Rivers.pdf", content: "JVBERi0=" }];
    expect(resendBody("receipt", { ...message, attachments })).toMatchObject({ attachments });
    expect(resendBody("receipt", { ...message, attachments: [] })).not.toHaveProperty("attachments");
  });

  it("passes extra headers only when there are some", () => {
    const headers = { "List-Unsubscribe": "<https://example.com/u>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
    expect(resendBody("checkin", { ...message, headers })).toMatchObject({ headers });
    expect(resendBody("checkin", { ...message, headers: {} })).not.toHaveProperty("headers");
  });
});

describe("recipientHash", () => {
  it("is a SHA-256 hex digest that ignores case and spaces", async () => {
    const hash = await recipientHash(" Jamie@Example.com ");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(await recipientHash("jamie@example.com"));
    expect(hash).not.toBe(await recipientHash("sam@example.com"));
  });
});

describe("liveSendRow", () => {
  it("records a send without the address, name, subject or content", async () => {
    const row = await liveSendRow("password_reset", ["jamie@example.com"], { ok: true, id: "re_123", status: 200 }, "2026-12-14T10:00:00.000Z");
    expect(row).toEqual({
      email_type: "password_reset",
      resend_id: "re_123",
      source: "live",
      status: "sent",
      error: null,
      recipient_hash: await recipientHash("jamie@example.com"),
      recipient_count: 1,
      sent_at: "2026-12-14T10:00:00.000Z",
    });
    const stored = JSON.stringify(row);
    expect(stored).not.toContain("@");
    expect(stored).not.toContain("Reset Your Password");
  });

  it("doesn't hash a list of staff, and keeps only a code when Resend refuses", async () => {
    const row = await liveSendRow("chat_alert", ["a@fettle.ie", "b@fettle.ie"], { ok: false, id: null, status: 422 }, "2026-12-14T10:00:00.000Z");
    expect(row).toMatchObject({ status: "failed", error: "http_422", recipient_hash: null, recipient_count: 2, resend_id: null });
  });

  it("names an unreachable Resend", () => {
    expect(failureCode(0)).toBe("network");
    expect(failureCode(500)).toBe("http_500");
  });
});

describe("postToResend", () => {
  const respond = (status: number, body: unknown): typeof fetch =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("posts to Resend with the key and returns its id", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ id: "re_abc" }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await postToResend("test-key", "password_reset", message, fetchImpl);
    expect(result).toEqual({ ok: true, id: "re_abc", status: 200 });
    expect(seen!.url).toBe(RESEND_EMAILS_URL);
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    expect(JSON.parse(String(seen!.init.body)).tags).toEqual([{ name: HUB_TYPE_TAG, value: "password_reset" }]);
  });

  it("reports a refusal without throwing", async () => {
    expect(await postToResend("k", "password_reset", message, respond(422, { message: "Invalid `to` field" }))).toEqual({
      ok: false,
      id: null,
      status: 422,
    });
  });

  it("reports a network failure as status 0", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("network down");
    }) as unknown as typeof fetch;
    expect(await postToResend("k", "password_reset", message, fetchImpl)).toEqual({ ok: false, id: null, status: 0 });
  });
});
