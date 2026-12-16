import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type AcuityAppointment,
  type AcuityCertificate,
  type AcuityProduct,
  appointmentSkipReason,
  bundleStage,
  claimKey,
  exactIlikePattern,
  findCertificate,
  isBookingAction,
  isValidAcuitySignature,
  needsProduct,
  parseWebhookBody,
  therapistFor,
} from "./logic";

const SIX = 996385; // 6 Session Bundle
const COUPLES_FIVE = 1967869; // Couples 5 x 60 min

const appt = (over: Partial<AcuityAppointment> = {}): AcuityAppointment => ({
  id: 101,
  email: "client@example.com",
  firstName: "Client",
  certificate: "ab12cd34",
  notes: "",
  canceled: false,
  calendar: "Sam Taylor",
  calendarID: 555,
  appointmentTypeID: 9,
  ...over,
});

const cert = (over: Partial<AcuityCertificate> = {}): AcuityCertificate => ({
  id: 7001,
  certificate: "AB12CD34",
  productID: SIX,
  type: "counts",
  remainingCounts: 2,
  ...over,
});

describe("the webhook body", () => {
  it("reads Acuity's form fields", () => {
    expect(parseWebhookBody("action=appointment.scheduled&id=123&calendarID=4&appointmentTypeID=5")).toEqual({
      action: "appointment.scheduled",
      appointmentId: 123,
    });
  });

  it("refuses a body without an appointment id", () => {
    expect(parseWebhookBody("action=scheduled")).toBeNull();
    expect(parseWebhookBody("action=scheduled&id=abc")).toBeNull();
    expect(parseWebhookBody("")).toBeNull();
  });

  it("acts on new bookings only", () => {
    expect(isBookingAction("scheduled")).toBe(true);
    expect(isBookingAction("appointment.scheduled")).toBe(true);
    expect(isBookingAction("appointment.rescheduled")).toBe(false);
    expect(isBookingAction("canceled")).toBe(false);
  });
});

describe("the signature", () => {
  const key = "test-api-key";
  const body = "action=appointment.scheduled&id=123";
  const good = createHmac("sha256", key).update(body).digest("base64");

  it("accepts Acuity's HMAC of the raw body", async () => {
    expect(await isValidAcuitySignature(body, good, key)).toBe(true);
  });

  it("refuses a missing, wrong or re-used signature", async () => {
    expect(await isValidAcuitySignature(body, null, key)).toBe(false);
    expect(await isValidAcuitySignature(body, "", key)).toBe(false);
    expect(await isValidAcuitySignature(`${body}0`, good, key)).toBe(false);
    expect(await isValidAcuitySignature(body, good, "another-key")).toBe(false);
  });
});

describe("which bookings are looked at", () => {
  it("goes on for a booking made with a bundle code", () => {
    expect(appointmentSkipReason(appt())).toBeNull();
  });

  it("skips My Fettle bookings, which the hub emails itself", () => {
    const notes = "Some notes\n\n[Bundle: 6 Session Bundle | Credits remaining: 2/6]";
    expect(appointmentSkipReason(appt({ notes }))).toBe("hub_booking");
  });

  it("skips bookings without a code, cancelled ones and ones without an email", () => {
    expect(appointmentSkipReason(appt({ certificate: "" }))).toBe("no_code");
    expect(appointmentSkipReason(appt({ certificate: null }))).toBe("no_code");
    expect(appointmentSkipReason(appt({ canceled: true }))).toBe("canceled");
    expect(appointmentSkipReason(appt({ email: "" }))).toBe("no_email");
    expect(appointmentSkipReason(appt({ email: "not an email" }))).toBe("no_email");
  });

  it("finds the bundle by its code, whatever the case", () => {
    const certs = [cert({ id: 1, certificate: "ZZZ" }), cert({ id: 2, certificate: "AB12CD34" })];
    expect(findCertificate(certs, " ab12cd34 ")?.id).toBe(2);
    expect(findCertificate(certs, "nope")).toBeNull();
    expect(findCertificate(certs, "")).toBeNull();
  });
});

describe("which email a bundle gets", () => {
  it("sends 'running low' at 2 and at 1 session left", () => {
    expect(bundleStage(cert({ remainingCounts: 2 }))).toMatchObject({ stage: "low", remaining: 2, packageName: "6 Session Bundle" });
    expect(bundleStage(cert({ remainingCounts: 1 }))).toMatchObject({ stage: "low", remaining: 1 });
  });

  it("sends 'used up' at 0, with the bundle's size", () => {
    expect(bundleStage(cert({ productID: COUPLES_FIVE, remainingCounts: 0 }))).toEqual({
      stage: "used_up",
      remaining: 0,
      packageName: "Couples 5 x 60 min",
      totalSessions: 5,
      product: "hub",
    });
  });

  it("sends nothing with 3 or more left", () => {
    expect(bundleStage(cert({ remainingCounts: 3 }))).toEqual({ skip: "plenty_left" });
  });

  it("counts minute-based bundles in sessions", () => {
    expect(bundleStage(cert({ type: "minutes", remainingCounts: null, remainingMinutes: 50 }))).toMatchObject({
      stage: "low",
      remaining: 1,
    });
  });

  it("leaves out coupons, gift money and products it can't size", () => {
    expect(bundleStage(cert({ type: "coupon" }))).toEqual({ skip: "not_a_bundle" });
    expect(bundleStage(cert({ type: "value", remainingCounts: null, remainingValue: 20 }))).toEqual({
      skip: "not_a_bundle",
    });
    expect(bundleStage(cert({ productID: 123456 }))).toEqual({ skip: "unknown_size" });
    expect(bundleStage(cert({ productID: null }))).toEqual({ skip: "unknown_size" });
  });

  it("claims one email per bundle per balance", () => {
    expect(claimKey(7001, 2)).toBe("bundle-email:7001:2");
    expect(claimKey(7001, 1)).not.toBe(claimKey(7001, 2));
    expect(claimKey(7001, 0)).not.toBe(claimKey(7002, 0));
  });
});

describe("bundles outside the seven My Fettle sells", () => {
  // Product names as they are in Fettle's Acuity account.
  const other = (name: string, over: Partial<AcuityCertificate> = {}): AcuityCertificate =>
    cert({ productID: 2292248, name, type: "minutes", remainingCounts: null, remainingMinutes: 100, ...over });
  const product = (over: Partial<AcuityProduct> = {}): AcuityProduct => ({ id: 2292248, kind: "package", ...over });

  it("count, sized from the name, with a plain name in the email", () => {
    expect(bundleStage(other("Legacy Therapy Bundle - 9 sessions"))).toEqual({
      stage: "low",
      remaining: 2,
      packageName: "9 Session Bundle",
      totalSessions: 9,
      product: "other",
    });
    expect(bundleStage(other("Bundle 6 x 50min Individual Appointment Sessions  (Legacy)", { remainingMinutes: 0 })))
      .toMatchObject({ stage: "used_up", totalSessions: 6, packageName: "6 Session Bundle" });
  });

  it("are sized from Acuity's product when the name doesn't say", () => {
    expect(bundleStage(other("End of Month Offer "), product({ minutes: 300 }))).toMatchObject({
      stage: "low",
      totalSessions: 6,
    });
    expect(bundleStage(other("First Steps Bundle - November 2026", { remainingMinutes: 0 }), product({ minutes: 200 })))
      .toMatchObject({ stage: "used_up", totalSessions: 4, packageName: "4 Session Bundle" });
    expect(
      bundleStage(
        other("Some Programme", { type: "appointments", remainingMinutes: null, remainingCounts: { 11: 1 } }),
        product({ appointmentTypeCounts: { 11: 6, 12: 6 } }),
      ),
    ).toMatchObject({ stage: "low", remaining: 1, totalSessions: 6 });
  });

  it("count 60-minute sessions for couples and youth bundles", () => {
    const couples = other("Couple's Therapy Bundle 5 x 60min Zoom Sessions", { remainingMinutes: 60 });
    expect(bundleStage(couples, product({ minutes: 300 }))).toMatchObject({
      stage: "low",
      remaining: 1,
      packageName: "Couples 5 Session Bundle",
    });
    // The product's minutes settle it when the name doesn't say: 450 ÷ 9 = 50.
    expect(bundleStage(other("Youth Therapy 9x Bundle", { remainingMinutes: 100 }), product({ minutes: 450 })))
      .toMatchObject({ stage: "low", remaining: 2, packageName: "Youth 9 Session Bundle" });
  });

  it("leave out monthly and weekly plans", () => {
    expect(bundleStage(other("Fettle+ - 4 Sessions Per Month"))).toEqual({ skip: "plan" });
    expect(bundleStage(other("Mastery Program (Monthly)"))).toEqual({ skip: "plan" });
    expect(bundleStage(other("Fettle Reset Package (9 Therapy Bundle)"), product({ kind: "subscription" }))).toEqual({
      skip: "plan",
    });
  });

  it("leave out single sessions and the insurance plan", () => {
    expect(bundleStage(other("Single Couples session"))).toEqual({ skip: "single_session" });
    expect(bundleStage(other("Individual Session Gift Certificate"), product({ minutes: 50 }))).toEqual({
      skip: "single_session",
    });
    expect(bundleStage(other("5x Sessions ( Insurance plan )"))).toEqual({ skip: "insurance_plan" });
    expect(bundleStage(other("Legacy 5x Sessions ( Insurance plan )"))).toEqual({ skip: "insurance_plan" });
  });

  it("leave out a product whose size can't be told", () => {
    expect(bundleStage(other("Intro + First Session"), product({ minutes: 120 }))).toEqual({ skip: "unknown_size" });
  });

  it("look up the product only for these", () => {
    expect(needsProduct(cert())).toBe(false);
    expect(needsProduct(other("End of Month Offer"))).toBe(true);
    expect(needsProduct(other("End of Month Offer", { type: "value" }))).toBe(false);
  });
});

describe("the details", () => {
  it("names the therapist, never a care team calendar", () => {
    expect(therapistFor(appt())).toBe("Sam Taylor");
    expect(therapistFor(appt({ calendarID: 12862331, calendar: "Care team" }))).toBeNull();
    expect(therapistFor(appt({ calendar: " " }))).toBeNull();
  });

  it("matches an account's email exactly, with no wildcards", () => {
    expect(exactIlikePattern("first_last@example.com")).toBe("first\\_last@example.com");
    expect(exactIlikePattern("a%b@example.com")).toBe("a\\%b@example.com");
    expect(exactIlikePattern("plain@example.com")).toBe("plain@example.com");
  });
});
