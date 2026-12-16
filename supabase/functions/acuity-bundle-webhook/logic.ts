// Pure logic for acuity-bundle-webhook: which Acuity bookings get a "bundle
// running low" or "bundle used up" email. No Deno or network imports, so it
// runs under Vitest (logic.test.ts).

import {
  type AcuityCertificate,
  BUNDLE_PRODUCTS,
  isSessionBundle,
  remainingCredits,
} from "../admin-bundles/logic.ts";
import { isCareTeamCalendar, normalizeEmail } from "../admin-customer-insights/logic.ts";
import { sessionsInBundle } from "../admin-receipts/logic.ts";

export type { AcuityCertificate };

/** The fields of Acuity's GET /appointments/{id} this function reads. */
export interface AcuityAppointment {
  id: number;
  email?: string | null;
  firstName?: string | null;
  certificate?: string | null;
  notes?: string | null;
  canceled?: boolean | null;
  calendar?: string | null;
  calendarID?: number | string | null;
  appointmentTypeID?: number | null;
}

/** A new booking: static webhooks send "scheduled", API-made ones "appointment.scheduled". */
export function isBookingAction(action: string | null | undefined): boolean {
  return action === "scheduled" || action === "appointment.scheduled";
}

/** Acuity posts a form: action=…&id=…&calendarID=…&appointmentTypeID=… */
export function parseWebhookBody(body: string): { action: string; appointmentId: number } | null {
  const params = new URLSearchParams(body);
  const action = params.get("action") ?? "";
  const appointmentId = Number(params.get("id"));
  if (!action || !Number.isInteger(appointmentId) || appointmentId <= 0) return null;
  return { action, appointmentId };
}

/**
 * The note book-with-package writes on every My Fettle bundle booking. Those
 * already get the email from the hub, so they're skipped here.
 */
const HUB_BUNDLE_NOTE = /\[Bundle: [^\]]*\| Credits remaining: \d+\/\d+\]/;

export type AppointmentSkip = "canceled" | "no_code" | "hub_booking" | "no_email";

/** Why a booking gets no bundle email, before looking at the bundle; null to go on. */
export function appointmentSkipReason(appt: AcuityAppointment): AppointmentSkip | null {
  if (appt.canceled) return "canceled";
  if (!(appt.certificate ?? "").trim()) return "no_code";
  if (HUB_BUNDLE_NOTE.test(appt.notes ?? "")) return "hub_booking";
  if (!normalizeEmail(appt.email)) return "no_email";
  return null;
}

/** The certificate a booking used, from an email search, matched by code. */
export function findCertificate(
  certificates: AcuityCertificate[],
  code: string | null | undefined,
): AcuityCertificate | null {
  const want = (code ?? "").trim().toUpperCase();
  if (!want) return null;
  return certificates.find((c) => (c.certificate ?? "").trim().toUpperCase() === want) ?? null;
}

/** Fewest sessions left that still gets the "running low" email, as the hub sends it. */
export const LOW_AT_OR_BELOW = 2;

/** The fields of Acuity's GET /products this function reads. */
export interface AcuityProduct {
  id: number;
  name?: string | null;
  /** "package" (bought once) or "subscription" (a monthly or weekly plan). */
  kind?: string | null;
  /** Total minutes in a minute-based package. */
  minutes?: number | string | null;
  /** Sessions per appointment type in a count-based package. */
  appointmentTypeCounts?: Record<string, number> | null;
}

/** Why a certificate gets no bundle email, from its product. */
export type NotABundle = "not_a_bundle" | "plan" | "single_session" | "insurance_plan" | "unknown_size";

/** Fettle+ and other monthly or weekly plans: they renew, so "buy your next bundle" doesn't fit. */
const PLAN_NAME = /fettle\s*\+|per\s+(?:month|week)|monthly|weekly|subscription|membership|pr\/mth/i;
/** The insurance plan: its clients claim through their insurer, not by buying a bundle. */
const INSURANCE_NAME = /insurance/i;
/** Sizes past this are a misread name, not a bundle. */
const MAX_SESSIONS = 30;

/** Minutes in one session of a product, from its name: "60min", couples or youth 60, else 50. */
function guessMinutesPerSession(title: string): number {
  const said = Number(title.match(/(\d+)\s*min/i)?.[1]);
  if (said >= 20 && said <= 120) return said;
  return /couple|youth|teen/i.test(title) ? 60 : 50;
}

/** A plain name for the email, as the hub names its own bundles: "6 Session Bundle". */
function plainBundleName(title: string, sessions: number): string {
  const prefix = /couple/i.test(title) ? "Couples " : /youth|teen/i.test(title) ? "Youth " : "";
  return `${prefix}${sessions} Session Bundle`;
}

export interface BundleShape {
  /** "hub" = one of the seven bundles My Fettle sells; "other" = any other Acuity bundle. */
  product: "hub" | "other";
  name: string;
  sessions: number;
  /** Minutes per session for a minute-based bundle outside the seven; null to use the shared rule. */
  minutesPerSession: number | null;
}

/** Whether bundleShape needs the product from Acuity's /products to size this certificate. */
export function needsProduct(cert: AcuityCertificate): boolean {
  return Boolean(cert.productID) && !BUNDLE_PRODUCTS[String(cert.productID)] && isSessionBundle(cert);
}

/**
 * What a certificate's product is as a bundle (its size, and the name the
 * email uses), or why it gets no email. Every bundle of two or more sessions
 * counts. Monthly or weekly plans, single sessions, the insurance plan,
 * coupons, gift money and products whose size can't be told don't.
 */
export function bundleShape(
  cert: AcuityCertificate,
  product?: AcuityProduct | null,
): BundleShape | { skip: NotABundle } {
  if (!isSessionBundle(cert)) return { skip: "not_a_bundle" };
  const known = cert.productID ? BUNDLE_PRODUCTS[String(cert.productID)] : undefined;
  if (known) return { product: "hub", name: known.name, sessions: known.sessions, minutesPerSession: null };

  const title = [cert.name, product?.name].map((s) => (s ?? "").trim()).find(Boolean) ?? "";
  if (String(product?.kind ?? "").toLowerCase() === "subscription" || PLAN_NAME.test(title)) return { skip: "plan" };
  if (INSURANCE_NAME.test(title)) return { skip: "insurance_plan" };

  const minutes = Number(product?.minutes);
  const hasMinutes = Number.isFinite(minutes) && minutes > 0;
  const guess = guessMinutesPerSession(title);
  let sessions = sessionsInBundle(title);
  if (sessions === null && hasMinutes && minutes % guess === 0) sessions = minutes / guess;
  if (sessions === null && product?.appointmentTypeCounts) {
    const counts = Object.values(product.appointmentTypeCounts).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (counts.length > 0) sessions = Math.max(...counts);
  }
  if (sessions === 1) return { skip: "single_session" };
  if (sessions === null || sessions < 2 || sessions > MAX_SESSIONS) return { skip: "unknown_size" };

  const perSession = hasMinutes && minutes % sessions === 0 ? minutes / sessions : guess;
  return { product: "other", name: plainBundleName(title, sessions), sessions, minutesPerSession: perSession };
}

export type BundleStage =
  | {
    stage: "low" | "used_up";
    remaining: number;
    packageName: string;
    totalSessions: number;
    product: "hub" | "other";
  }
  | { skip: NotABundle | "plenty_left" };

/** Which email a bundle's balance calls for, or why it gets none. */
export function bundleStage(cert: AcuityCertificate, product?: AcuityProduct | null): BundleStage {
  const shape = bundleShape(cert, product);
  if ("skip" in shape) return shape;
  const minutesLeft = Number(cert.remainingMinutes ?? 0);
  const remaining = shape.minutesPerSession && String(cert.type ?? "").toLowerCase() === "minutes"
    ? (Number.isFinite(minutesLeft) ? Math.max(0, Math.floor(minutesLeft / shape.minutesPerSession)) : 0)
    : remainingCredits(cert);
  if (remaining > LOW_AT_OR_BELOW) return { skip: "plenty_left" };
  return {
    stage: remaining === 0 ? "used_up" : "low",
    remaining,
    packageName: shape.name,
    totalSessions: shape.sessions,
    product: shape.product,
  };
}

/**
 * One email per bundle per balance: a retried webhook, or a session cancelled
 * and booked again, doesn't send it twice. Held in booking_claims.
 */
export function claimKey(certificateId: number, remaining: number): string {
  return `bundle-email:${certificateId}:${remaining}`;
}

/** How long a claim blocks a repeat: longer than any bundle lasts. */
export const CLAIM_TTL_SECONDS = 400 * 24 * 60 * 60;

/** The therapist to offer to continue with, never a care team calendar. */
export function therapistFor(appt: AcuityAppointment): string | null {
  if (isCareTeamCalendar(appt.calendarID)) return null;
  const name = (appt.calendar ?? "").trim();
  return name || null;
}

/** An email address as an exact, case-blind ilike pattern (no wildcards). */
export function exactIlikePattern(email: string): string {
  return email.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Acuity signs each webhook: X-Acuity-Signature is the base64 HMAC-SHA256 of
 * the raw body, keyed with the account's API key.
 */
export async function acuitySignature(body: string, apiKey: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(apiKey), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  let binary = "";
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function isValidAcuitySignature(
  body: string,
  signature: string | null | undefined,
  apiKey: string,
): Promise<boolean> {
  if (!signature || !apiKey) return false;
  const expected = await acuitySignature(body, apiKey);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
