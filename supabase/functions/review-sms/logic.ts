// Trustpilot review request texts: who is due one, the phone number, and the
// text itself. Pure: no Deno or network imports, so Vitest covers it
// (logic.test.ts) and the admin page can import it.
//
// Who is due a text:
//   - A verified client (has an email) whose third paid therapy session
//     (individual, couples or youth all count towards the number) took place
//     1 to 3 days ago. Day 1 is the plan; days 2 and 3 catch the weekend and
//     a missed run.
//   - That session is individual or couples therapy, not on a care team
//     calendar. Youth sessions are left out: the number on the booking is
//     usually a parent's.
//   - Never texted before (one text per client and per number, ever).
//   - An Irish mobile number on the booking, not on the opt-out list.
//   - With REVIEW_SMS_AUDIENCE "consented" (the default): ticked marketing
//     consent on my.fettle.ie. With "everyone": all of the above.
//
// FAIRNESS: Trustpilot's guidelines forbid choosing who to invite by how
// happy they seem. Nothing here reads ratings, reviews, outcomes or
// anything else that says how the sessions went, and nothing may be added
// that does. Everyone who reaches the same point is asked the same way.

import type { CustomerHistory, NumberedSession } from "../admin-analytics/logic.ts";
import { CARE_TEAM_CALENDAR_IDS } from "../admin-customer-insights/logic.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The paid therapy session after which the text goes. */
export const REVIEW_SESSION_NUMBER = 3;
/** The first day after that session a text can go. */
export const REVIEW_FIRST_DAY = 1;
/** The last day: a weekday run on Monday still reaches a Friday session. */
export const REVIEW_LAST_DAY = 3;
/** More clients due than this in one run means something is wrong: send nothing. */
export const DEFAULT_MAX_PER_RUN = 30;

/** Sessions that count towards the session number. */
const THERAPY_CATEGORIES = new Set<string>(["individual", "couples", "youth"]);
/** Sessions after which a text can go. */
export const REVIEW_SERVICES = ["individual", "couples"] as const;
export type ReviewService = (typeof REVIEW_SERVICES)[number];
const REVIEW_SERVICE_SET = new Set<string>(REVIEW_SERVICES);

export type Audience = "consented" | "everyone";

export interface ReviewCandidate {
  customerKey: string;
  /** The third paid therapy session (Acuity appointment id). */
  sessionId: number;
  sessionAt: number;
  service: ReviewService;
  calendarId: number | null;
  sessionNumber: number;
  /** Whole days since the session (1, 2 or 3). */
  days: number;
}

export interface CandidateCounts {
  /** Third paid therapy session 1 to 3 days ago. */
  inWindow: number;
  /** Of those, a youth session (left out). */
  youth: number;
  /** Of those, on a care team calendar (left out). */
  careTeam: number;
  /** Of those, no email, so the session number can't be trusted (left out). */
  unverified: number;
}

/**
 * Clients whose third paid therapy session was 1 to 3 days ago. Oldest
 * session first, so a catch-up run reaches day-3 clients first.
 */
export function reviewCandidates(
  histories: CustomerHistory[],
  now: number,
): { candidates: ReviewCandidate[]; counts: CandidateCounts } {
  const counts: CandidateCounts = { inWindow: 0, youth: 0, careTeam: 0, unverified: 0 };
  const candidates: ReviewCandidate[] = [];

  for (const h of histories) {
    const therapy = h.sessions.filter(
      (s) => s.kind === "therapy" && s.category !== null && THERAPY_CATEGORIES.has(s.category),
    );
    const session: NumberedSession | undefined = therapy[REVIEW_SESSION_NUMBER - 1];
    if (!session || session.at > now) continue;
    const days = Math.floor((now - session.at) / DAY_MS);
    if (days < REVIEW_FIRST_DAY || days > REVIEW_LAST_DAY) continue;

    counts.inWindow++;
    if (!h.verified) {
      counts.unverified++;
      continue;
    }
    if (session.calendarId !== null && CARE_TEAM_CALENDAR_IDS.has(session.calendarId)) {
      counts.careTeam++;
      continue;
    }
    if (!REVIEW_SERVICE_SET.has(session.category as string)) {
      counts.youth++;
      continue;
    }
    candidates.push({
      customerKey: h.key,
      sessionId: session.id,
      sessionAt: session.at,
      service: session.category as ReviewService,
      calendarId: session.calendarId,
      sessionNumber: REVIEW_SESSION_NUMBER,
      days,
    });
  }

  candidates.sort((a, b) => a.sessionAt - b.sessionAt || a.sessionId - b.sessionId);
  return { candidates, counts };
}

/**
 * An Irish mobile number in 353... form ("353871234567"), or null when the
 * number isn't one. Takes 087 123 4567, +353 87 123 4567, 00353871234567 and
 * +353 (0)87 123 4567.
 */
export function irishMobile(raw: string | null | undefined): string | null {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("3530")) digits = `353${digits.slice(4)}`;
  else if (digits.startsWith("0")) digits = `353${digits.slice(1)}`;
  return /^3538[3-9]\d{7}$/.test(digits) ? digits : null;
}

/** The number as Sendmode's examples write it: 0871234567. */
export function nationalNumber(mobile353: string): string {
  return `0${mobile353.slice(3)}`;
}

/** SHA-256 of the number in 353... form, as hex. Lets an opt-out match later texts without storing the number. */
export async function phoneHash(mobile353: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(mobile353));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type SkipReason = "already_asked" | "no_mobile" | "suppressed" | "no_consent";

export interface SkipContext {
  /** Clients already texted. */
  askedClients: Set<string>;
  /** Numbers already texted (hashes). */
  askedPhones: Set<string>;
  /** Each session's number hash; null when the booking has no Irish mobile. */
  phones: Map<number, string | null>;
  /** Numbers on the opt-out list (hashes). */
  suppressed: Set<string>;
  /** Clients who ticked marketing consent on my.fettle.ie. */
  consented: Set<string>;
  audience: Audience;
}

/** Why a candidate gets no text, or null when they're due one. */
export function skipReason(candidate: ReviewCandidate, ctx: SkipContext): SkipReason | null {
  if (ctx.askedClients.has(candidate.customerKey)) return "already_asked";
  const phone = ctx.phones.get(candidate.sessionId) ?? null;
  if (!phone) return "no_mobile";
  if (ctx.askedPhones.has(phone)) return "already_asked";
  if (ctx.suppressed.has(phone)) return "suppressed";
  if (ctx.audience === "consented" && !ctx.consented.has(candidate.customerKey)) return "no_consent";
  return null;
}

export function parseAudience(value: string | null | undefined): Audience {
  return value?.trim().toLowerCase() === "everyone" ? "everyone" : "consented";
}

/** The run's cap from REVIEW_SMS_MAX_PER_RUN, or the default. */
export function maxPerRun(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 200 ? n : DEFAULT_MAX_PER_RUN;
}

/**
 * The Trustpilot link from TRUSTPILOT_REVIEW_URL, or null when it isn't an
 * https link on trustpilot.com short enough for one text.
 */
export function trustpilotUrl(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw || raw.length > 60) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:") return null;
    if (host !== "trustpilot.com" && !host.endsWith(".trustpilot.com")) return null;
    return raw;
  } catch {
    return null;
  }
}

/** The sender name from SENDMODE_SENDER_ID: letters and digits, up to 11. Default Fettle. */
export function senderId(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  return /^[A-Za-z0-9]{1,11}$/.test(raw) ? raw : "Fettle";
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random token for one text's opt-out link: 12 bytes, 16 characters. */
export function newOptOutToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
}

export function isOptOutToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16}$/.test(value);
}

export const HUB_URL = "https://my.fettle.ie";

export function optOutUrl(token: string): string {
  return `${HUB_URL}/stop/${token}`;
}

// The GSM 03.38 basic character set. A text in these characters fits 160 in
// one part; any other character (a fada on á, í, ó or ú, an emoji, curly
// quotes) switches the whole text to 70 characters a part.
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_SET = new Set([...GSM_BASIC]);

export function isGsmText(text: string): boolean {
  return [...text].every((char) => GSM_SET.has(char));
}

/** How many SMS parts a text takes. */
export function smsParts(text: string): number {
  const length = [...text].length;
  if (isGsmText(text)) return length <= 160 ? 1 : Math.ceil(length / 153);
  return length <= 70 ? 1 : Math.ceil(length / 67);
}

export interface ReviewText {
  text: string;
  parts: number;
  /** Whether the first name is in it. */
  named: boolean;
}

/** "sam o'brien" → "Sam". Null when there's nothing usable. */
export function greetingName(firstName: string | null | undefined): string | null {
  const first = (firstName ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || first.length > 20 || !/^\p{L}[\p{L}'-]*$/u.test(first)) return null;
  return first.charAt(0).toLocaleUpperCase("en-IE") + first.slice(1);
}

/**
 * The text. Neutral on purpose, as Trustpilot asks: no hint of the rating
 * wanted and nothing offered for a review. It says nothing about therapy,
 * because it can show on a locked phone. The first name is left out when it
 * would make the text longer than one part.
 */
export function reviewText(input: { firstName: string | null; trustpilotUrl: string; optOutUrl: string }): ReviewText {
  const body = (greeting: string) =>
    `${greeting}, would you review Fettle on Trustpilot? ${input.trustpilotUrl} Opt out: ${input.optOutUrl}`;
  const name = greetingName(input.firstName);
  if (name) {
    const named = body(`Hi ${name}`);
    if (smsParts(named) === 1) return { text: named, parts: 1, named: true };
  }
  const plain = body("Hi");
  return { text: plain, parts: smsParts(plain), named: false };
}

export type Delivery = "delivered" | "dispatched" | "expired" | "undelivered" | "rejected" | "blocked";

/** Sendmode's delivery report Status, or null for anything else. */
export function parseDeliveryStatus(value: string | null | undefined): Delivery | null {
  switch ((value ?? "").trim().toUpperCase()) {
    case "DELIVRD":
      return "delivered";
    case "DISPATCHED":
      return "dispatched";
    case "EXPIRED":
      return "expired";
    case "UNDELIV":
      return "undelivered";
    case "REJECTD":
      return "rejected";
    case "OPTED OUT - BLOCKED":
      return "blocked";
    default:
      return null;
  }
}

/** Whether a report should replace the one already recorded: a final answer beats "dispatched". */
export function replacesDelivery(current: Delivery | null, next: Delivery): boolean {
  return current === null || current === "dispatched" || next !== "dispatched";
}

export interface SendmodeResult {
  ok: boolean;
  /** A short code for the row: sendmode_11, http_500, network. Null when ok. */
  error: string | null;
}

/** Reads Sendmode's answer to /v2/send. */
export function parseSendResponse(httpStatus: number, body: unknown): SendmodeResult {
  const b = body && typeof body === "object" ? (body as { status?: unknown; statusCode?: unknown }) : null;
  if (b && b.status === "OK" && b.statusCode === 0) return { ok: true, error: null };
  if (b && typeof b.statusCode === "number" && Number.isInteger(b.statusCode)) {
    return { ok: false, error: `sendmode_${Math.abs(b.statusCode)}` };
  }
  return { ok: false, error: httpStatus >= 200 && httpStatus < 300 ? "sendmode_unexpected" : `http_${httpStatus}` };
}

/** The hour in Ireland (0 to 23) at a moment. */
export function dublinHour(now: number): number {
  const hour = new Intl.DateTimeFormat("en-IE", { timeZone: "Europe/Dublin", hour: "numeric", hourCycle: "h23" })
    .formatToParts(new Date(now))
    .find((part) => part.type === "hour")?.value;
  return Number(hour);
}

/** Texts go only between 09:00 and 20:00 Irish time. */
export function isSendingHour(now: number): boolean {
  const hour = dublinHour(now);
  return hour >= 9 && hour < 20;
}

export interface RunSummary {
  live: boolean;
  audience: Audience;
  candidates: number;
  counts: CandidateCounts;
  skipped: Partial<Record<SkipReason, number>>;
  due: number;
  sent: number;
  failed: number;
  /** More due than the cap: nothing was sent. */
  overCap: boolean;
  /** Outside 09:00 to 20:00 Irish time: nothing was checked. */
  quiet: boolean;
  /** Acuity ids of the sessions due, for checking a dry run. Never names or numbers. */
  sessions: { sessionId: number; days: number; service: ReviewService }[];
}

export function emptySummary(live: boolean, audience: Audience): RunSummary {
  return {
    live,
    audience,
    candidates: 0,
    counts: { inWindow: 0, youth: 0, careTeam: 0, unverified: 0 },
    skipped: {},
    due: 0,
    sent: 0,
    failed: 0,
    overCap: false,
    quiet: false,
    sessions: [],
  };
}

/** One review_sms row as the admin page sees it: no customer key, number or token. */
export interface ReviewSmsRow {
  createdAt: string;
  sentAt: string | null;
  status: "claimed" | "sent" | "failed";
  delivery: Delivery | null;
  optedOut: boolean;
  service: ReviewService;
  error: string | null;
}

export interface ReviewSmsStats {
  sent: number;
  failed: number;
  delivered: number;
  /** Sent, and Sendmode said it didn't reach the phone (expired, undelivered, rejected, blocked). */
  notDelivered: number;
  /** Sent, no final report yet. */
  waiting: number;
  optedOut: number;
}

/** Totals for rows created since `since` (ms). */
export function summariseReviewSms(rows: ReviewSmsRow[], since: number): ReviewSmsStats {
  const stats: ReviewSmsStats = { sent: 0, failed: 0, delivered: 0, notDelivered: 0, waiting: 0, optedOut: 0 };
  for (const row of rows) {
    if (Date.parse(row.createdAt) < since) continue;
    if (row.optedOut) stats.optedOut++;
    if (row.status === "failed") {
      stats.failed++;
      continue;
    }
    if (row.status !== "sent") continue;
    stats.sent++;
    if (row.delivery === "delivered") stats.delivered++;
    else if (row.delivery === null || row.delivery === "dispatched") stats.waiting++;
    else stats.notDelivered++;
  }
  return stats;
}
