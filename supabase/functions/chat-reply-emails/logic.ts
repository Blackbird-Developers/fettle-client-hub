// Pure helpers for chat-reply-emails: which visitors get an email about a
// reply they haven't seen, and what it says. No Deno or Supabase imports, so
// vitest can run them.

import { escapeHtml } from "../chat-visitor/logic.ts";

/** A reply has to go unseen this long before the visitor is emailed. */
export const UNSEEN_FOR_MS = 5 * 60 * 1000;
/** Replies older than this are never emailed (e.g. on the first run, or after an outage). */
export const MAX_REPLY_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/** After an email the visitor hasn't come back from, wait this long before another. */
export const REMIND_AFTER_MS = 12 * 60 * 60 * 1000;
/** Most reply emails in any hour. They share the Resend account with booking emails. */
export const REPLY_EMAILS_PER_HOUR = 60;
/** Most replies quoted in one email, newest kept. */
export const MAX_REPLIES_IN_EMAIL = 3;
/** Longest reply quoted in full; longer ones are cut. */
export const MAX_REPLY_CHARS = 1500;

export interface ConversationForEmail {
  visitor_email: string | null;
  last_message_at: string;
  last_message_sender: string | null;
  visitor_last_read_at: string | null;
  visitor_notified_at: string | null;
}

export interface ReplyForEmail {
  body: string;
  sender_name: string | null;
  created_at: string;
}

const time = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

/**
 * True when the visitor should be emailed about the conversation's latest
 * reply now: the team spoke last, the visitor left an email, the reply has
 * gone unseen for UNSEEN_FOR_MS (but isn't older than MAX_REPLY_AGE_MS), and
 * we haven't already emailed about it. After an email they haven't come back
 * from, further replies wait REMIND_AFTER_MS, so a run of replies is one email.
 */
export function needsReplyEmail(c: ConversationForEmail, nowMs: number): boolean {
  if (c.last_message_sender !== "admin" || !c.visitor_email) return false;
  const replyAt = time(c.last_message_at);
  if (!Number.isFinite(replyAt)) return false;
  if (nowMs - replyAt < UNSEEN_FOR_MS || nowMs - replyAt > MAX_REPLY_AGE_MS) return false;

  const readAt = time(c.visitor_last_read_at);
  if (Number.isFinite(readAt) && readAt >= replyAt) return false;

  const notifiedAt = time(c.visitor_notified_at);
  if (Number.isFinite(notifiedAt)) {
    if (notifiedAt >= replyAt) return false;
    const backSinceEmail = Number.isFinite(readAt) && readAt >= notifiedAt;
    if (!backSinceEmail && nowMs - notifiedAt < REMIND_AFTER_MS) return false;
  }
  return true;
}

/** Replies after this time are the ones the visitor hasn't seen. */
export function unseenSince(c: Pick<ConversationForEmail, "visitor_last_read_at" | "visitor_notified_at">): string {
  const times = [c.visitor_last_read_at, c.visitor_notified_at].filter((t): t is string => !!t);
  return times.sort((a, b) => time(a) - time(b)).pop() ?? "1970-01-01T00:00:00Z";
}

/** The first word of a name, or null. */
export function firstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first ? first.slice(0, 40) : null;
}

function cut(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_REPLY_CHARS ? `${trimmed.slice(0, MAX_REPLY_CHARS).trimEnd()}…` : trimmed;
}

/**
 * The email to the visitor. It quotes only what staff wrote, never the
 * visitor's own messages, because the address was typed by the visitor and
 * isn't verified.
 */
export function replyEmail(input: {
  visitorName: string | null;
  /** Oldest first. */
  replies: ReplyForEmail[];
  chatUrl: string;
  replyTo: string;
}): { subject: string; html: string; text: string } {
  const replies = input.replies.slice(-MAX_REPLIES_IN_EMAIL);
  const staff = firstName(replies[replies.length - 1]?.sender_name);
  const who = staff ? `${staff} from Fettle` : "The Fettle team";
  const hello = `Hi ${firstName(input.visitorName) ?? "there"},`;
  const subject = `${who} replied to your message`;
  const intro = `${who} replied to the message you sent us in the chat on fettle.ie:`;
  const howTo =
    "The chat opens with your conversation in the browser you used before. You can also reply to this email.";
  const footer =
    "You're getting this because this email address was left in the chat on fettle.ie. If that wasn't you, you can ignore this email. The chat isn't monitored for emergencies: if you need urgent help, call 999 or 112, or Samaritans free on 116 123.";

  const quoted = replies
    .map(
      (r) =>
        `<div style="background:#fdf5eb;border-radius:12px;padding:14px 16px;margin:0 0 10px;white-space:pre-wrap;font-size:15px;line-height:1.5">${escapeHtml(cut(r.body))}</div>`,
    )
    .join("\n  ");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#2d2c2b">
  <p style="margin:0 0 16px;font-size:16px">${escapeHtml(hello)}</p>
  <p style="margin:0 0 16px;font-size:16px">${escapeHtml(intro)}</p>
  ${quoted}
  <p style="margin:20px 0 0"><a href="${escapeHtml(input.chatUrl)}" style="background:#ff7300;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold;display:inline-block">Continue the chat</a></p>
  <p style="margin:16px 0 0;font-size:14px;color:#5f5d5a">${escapeHtml(howTo)}</p>
  <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#8a857e">${escapeHtml(footer)}</p>
</div>`;

  const text = [
    hello,
    "",
    intro,
    "",
    ...replies.map((r) => cut(r.body).split("\n").map((l) => `> ${l}`).join("\n")).flatMap((q) => [q, ""]),
    `Continue the chat: ${input.chatUrl}`,
    howTo,
    "",
    footer,
  ].join("\n");

  return { subject, html, text };
}
