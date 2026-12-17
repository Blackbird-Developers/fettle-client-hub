// Pure parts of sending a hub email and recording it (see hubEmail.ts for the
// Deno wrapper the edge functions use). No Deno or network imports, so Vitest
// covers it (hubEmailCore.test.ts) and the admin can import it.
//
// PRIVACY: a record holds the email type, Resend's id, a SHA-256 hash of the
// recipient address and what happened to the email. Never the address, a
// name, the subject or the content, and never Resend's error text (it can
// quote the address): only a short code.

import type { HubEmailType } from "./emailTypes.ts";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";

/** The Resend tag that names the hub email type; webhook events echo it back. */
export const HUB_TYPE_TAG = "hub_type";

/** A file sent with the email: its name and its bytes as base64. */
export interface HubEmailAttachment {
  filename: string;
  content: string;
}

export interface HubEmailMessage {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string | string[];
  attachments?: HubEmailAttachment[];
  /** Extra email headers, such as List-Unsubscribe for one-click unsubscribe. */
  headers?: Record<string, string>;
}

export interface HubEmailResult {
  /** Resend accepted the email. */
  ok: boolean;
  /** Resend's id for the email, when it accepted it. */
  id: string | null;
  /** Resend's HTTP status, or 0 when it couldn't be reached. */
  status: number;
}

/** A row for public.hub_email_sends. */
export interface HubEmailSendRow {
  email_type: string;
  resend_id: string | null;
  source: "live" | "import";
  status: "sent" | "failed";
  error: string | null;
  recipient_hash: string | null;
  recipient_count: number;
  sent_at: string;
  delivered_at?: string | null;
  opened_at?: string | null;
  first_clicked_at?: string | null;
  click_count?: number;
  bounced_at?: string | null;
  complained_at?: string | null;
}

export function recipients(to: string | string[]): string[] {
  return (Array.isArray(to) ? to : [to]).map((address) => address.trim()).filter(Boolean);
}

/** The JSON body for POST /emails, with the hub type as a tag. */
export function resendBody(type: HubEmailType, message: HubEmailMessage): Record<string, unknown> {
  return {
    from: message.from,
    to: recipients(message.to),
    subject: message.subject,
    html: message.html,
    ...(message.text === undefined ? {} : { text: message.text }),
    ...(message.replyTo === undefined ? {} : { reply_to: message.replyTo }),
    ...(message.attachments?.length ? { attachments: message.attachments } : {}),
    ...(message.headers && Object.keys(message.headers).length ? { headers: message.headers } : {}),
    tags: [{ name: HUB_TYPE_TAG, value: type }],
  };
}

/**
 * SHA-256 of the lowercased, trimmed address, as hex. Lets the admin count
 * people without keeping their address.
 */
export async function recipientHash(address: string): Promise<string> {
  const bytes = new TextEncoder().encode(address.trim().toLowerCase());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A short code for a failed send: never Resend's message text. */
export function failureCode(status: number): string {
  return status === 0 ? "network" : `http_${status}`;
}

/** The row recording one send, live from the helper. */
export async function liveSendRow(
  type: HubEmailType,
  to: string | string[],
  result: HubEmailResult,
  sentAt: string,
): Promise<HubEmailSendRow> {
  const list = recipients(to);
  return {
    email_type: type,
    resend_id: result.id,
    source: "live",
    status: result.ok ? "sent" : "failed",
    error: result.ok ? null : failureCode(result.status),
    // Only a single recipient is a person to count; staff alerts go to a list.
    recipient_hash: list.length === 1 ? await recipientHash(list[0]) : null,
    recipient_count: Math.min(list.length, 50),
    sent_at: sentAt,
  };
}

/**
 * POST the email to Resend. Never throws: a network error or a refusal comes
 * back as ok = false with the status (0 when Resend couldn't be reached).
 */
export async function postToResend(
  apiKey: string,
  type: HubEmailType,
  message: HubEmailMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<HubEmailResult> {
  try {
    const response = await fetchImpl(RESEND_EMAILS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(resendBody(type, message)),
    });
    const data = (await response.json().catch(() => null)) as { id?: unknown } | null;
    const id = response.ok && typeof data?.id === "string" ? data.id : null;
    return { ok: response.ok, id, status: response.status };
  } catch {
    return { ok: false, id: null, status: 0 };
  }
}
