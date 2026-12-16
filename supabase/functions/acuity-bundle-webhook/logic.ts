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

export type BundleStage =
  | { stage: "low" | "used_up"; remaining: number; packageName: string; totalSessions: number }
  | { skip: "not_a_bundle" | "plenty_left" };

/**
 * Which email a bundle's balance calls for. Only Fettle's seven session
 * bundles count: single-session credits, coupons and gift money don't.
 */
export function bundleStage(cert: AcuityCertificate): BundleStage {
  const product = cert.productID ? BUNDLE_PRODUCTS[String(cert.productID)] : undefined;
  if (!product || !isSessionBundle(cert)) return { skip: "not_a_bundle" };
  const remaining = remainingCredits(cert);
  if (remaining > LOW_AT_OR_BELOW) return { skip: "plenty_left" };
  return {
    stage: remaining === 0 ? "used_up" : "low",
    remaining,
    packageName: product.name,
    totalSessions: product.sessions,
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
