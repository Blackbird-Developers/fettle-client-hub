import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CARD_STYLE, FETTLE_PHONE, LOGO_ROW } from "../../supabase/functions/_shared/emailLayout.ts";
import { HUB_EMAIL_TYPES } from "../../supabase/functions/_shared/emailTypes.ts";
import { classifySubject } from "../../supabase/functions/admin-hub-emails/logic.ts";
import { EMAIL_SWITCH_IDS, type EmailSwitches } from "../../supabase/functions/admin-hub-emails/switches.ts";
import { HUB_EMAILS, applySwitches, filterHubEmails, findHubEmail, sortedHubEmails } from "./hubEmails";

const copyOf = (email: (typeof HUB_EMAILS)[number]) =>
  [
    email.name,
    email.trigger,
    email.record,
    email.subjectPattern,
    email.to ?? "",
    ...(email.notes ?? []),
    email.switch?.on ?? "",
    email.switch?.off ?? "",
  ].join("\n");

const switchesWith = (on: Partial<EmailSwitches>): EmailSwitches => ({
  ...(Object.fromEntries(EMAIL_SWITCH_IDS.map((id) => [id, false])) as EmailSwitches),
  ...on,
});

describe("hub email catalogue", () => {
  it("lists every email type the hub sends, once, with a preview", () => {
    for (const type of HUB_EMAIL_TYPES) {
      const entries = HUB_EMAILS.filter((email) => email.id === type);
      expect(entries, type).toHaveLength(1);
      expect(entries[0].status === "live" || entries[0].status === "off", type).toBe(true);
      expect(entries[0].render, type).toBeTypeOf("function");
    }
  });

  it("marks everything else as not sent by the hub, without a preview", () => {
    const others = HUB_EMAILS.filter((email) => !(HUB_EMAIL_TYPES as readonly string[]).includes(email.id));
    expect(others.map((email) => [email.id, email.status])).toEqual([
      ["signup_confirmation", "supabase"],
      ["booking_confirmed_old", "unused"],
      ["bundle_bought", "unused"],
      ["monthly_credit_summary", "unused"],
    ]);
    for (const email of others) expect(email.render, email.id).toBeUndefined();
  });

  it("has unique ids", () => {
    expect(new Set(HUB_EMAILS.map((email) => email.id)).size).toBe(HUB_EMAILS.length);
  });

  it("renders each preview with the sample data, never a blank email", () => {
    for (const email of HUB_EMAILS.filter((e) => e.render)) {
      const rendered = email.render!();
      expect(rendered.subject.length, email.id).toBeGreaterThan(5);
      expect(rendered.html.length, email.id).toBeGreaterThan(200);
      expect(rendered.html, email.id).not.toContain("undefined");
      expect(rendered.html, email.id).not.toContain("[object Object]");
    }
    expect(findHubEmail("booking_confirmed_card")!.render!().html).toContain("Sam Taylor");
    expect(findHubEmail("payment_reminder")!.render!().html).toContain("Jamie");
  });

  it("shows the same subjects the functions send", () => {
    // The date's comma depends on the runtime's en-IE data, so only its parts are checked.
    expect(findHubEmail("booking_confirmed_card")!.render!().subject).toMatch(
      /^Booking Confirmed: Individual Therapy on Friday,? 18 December 2026$/
    );
    expect(findHubEmail("booking_confirmed_bundle")!.render!().subject).toBe("Session Booked - 3 credits remaining");
    expect(findHubEmail("session_moved")!.render!().subject).toMatch(
      /^Session moved: Individual Therapy on Friday,? 18 December 2026$/
    );
    expect(findHubEmail("bundle_low")!.render!().subject).toBe("Only 2 Sessions Remaining in Your Package");
    expect(findHubEmail("payment_reminder")!.render!().subject).toBe("Payment reminder for your upcoming session");
    expect(findHubEmail("bundle_code_refused")!.render!().subject).toBe(
      "Jamie Sample couldn't use bundle code SAMPLE-1234 (bundle expired)"
    );
  });

  it("uses sample addresses only in previews", () => {
    for (const email of HUB_EMAILS.filter((e) => e.render)) {
      const { html, text } = email.render!();
      const addresses = `${html}\n${text ?? ""}`.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
      for (const address of addresses) {
        expect(address.endsWith("@example.com") || address.endsWith("@fettle.ie"), `${email.id}: ${address}`).toBe(
          true
        );
      }
    }
  });

  it("gives every email the shared design (_shared/emailLayout.ts)", () => {
    for (const email of HUB_EMAILS.filter((e) => e.render)) {
      const { html } = email.render!();
      expect(html.startsWith("<!DOCTYPE html>"), email.id).toBe(true);
      expect(html.split(CARD_STYLE), email.id).toHaveLength(2);
      expect(html.split(LOGO_ROW), email.id).toHaveLength(2);
      expect(html, email.id).not.toContain("—");
      // The invites keep the content team's body: several buttons, in two colours.
      if (email.id.startsWith("portal_invite_")) continue;
      expect(html, email.id).not.toMatch(/gradient|box-shadow|display: ?flex/);
      expect((html.match(/class="button"/g) ?? []).length, email.id).toBe(email.id === "receipt" ? 0 : 1);
    }
  });

  it("gives clients Fettle's one phone number, in the email and its plain-text version", () => {
    const withPhone = HUB_EMAILS.filter((e) => e.render && /^(booking_|portal_invite_)/.test(e.id));
    expect(withPhone.length).toBeGreaterThan(0);
    for (const email of withPhone) {
      const { html, text } = email.render!();
      expect(html, email.id).toContain(`href="${FETTLE_PHONE.href}"`);
      expect(html, email.id).toContain(`>${FETTLE_PHONE.display}</a>`);
      expect(text, email.id).toContain(FETTLE_PHONE.display);
    }
    for (const email of HUB_EMAILS.filter((e) => e.render)) {
      const { html, text } = email.render!();
      expect(`${html}\n${text ?? ""}`, email.id).not.toMatch(/912 ?5688/);
    }
  });

  it("writes the page's own copy without em dashes", () => {
    for (const email of HUB_EMAILS) expect(copyOf(email), email.id).not.toContain("—");
  });
});

describe("filterHubEmails", () => {
  it("counts each audience's emails that go out, and the ones that don't", () => {
    const counts = Object.fromEntries(
      (["all", "client", "visitor", "staff", "therapist", "not-sent"] as const).map((f) => [f, filterHubEmails(f).length])
    );
    expect(counts).toEqual({ all: 21, client: 11, visitor: 1, staff: 2, therapist: 1, "not-sent": 6 });
  });
});

describe("applySwitches", () => {
  it("gives every switch to at least one email, and only switches that exist", () => {
    const used = new Set(HUB_EMAILS.flatMap((email) => (email.switch ? [email.switch.id] : [])));
    expect([...used].sort()).toEqual([...EMAIL_SWITCH_IDS].sort());
  });

  it("leaves the catalogue as written until the switches are read", () => {
    expect(applySwitches(HUB_EMAILS, undefined)).toBe(HUB_EMAILS);
    expect(applySwitches(HUB_EMAILS, null)).toBe(HUB_EMAILS);
  });

  it("shows an email as sending when its switch is on, and switched off when it's off", () => {
    const on = applySwitches(HUB_EMAILS, switchesWith({ checkin: true, first_session: true, portal_invite_enquiries: true }));
    const status = (list: typeof HUB_EMAILS, id: string) => list.find((email) => email.id === id)!.status;
    expect(status(on, "checkin")).toBe("live");
    expect(status(on, "first_session")).toBe("live");
    expect(status(on, "portal_invite_enquiries")).toBe("live");
    expect(on.find((email) => email.id === "checkin")!.switchOn).toBe(true);

    const off = applySwitches(HUB_EMAILS, switchesWith({}));
    expect(status(off, "payment_reminder")).toBe("off");
    expect(status(off, "portal_invite_clients")).toBe("off");
    expect(off.find((email) => email.id === "payment_reminder")!.switchOn).toBe(false);
  });

  it("keeps the bundle emails sending when their switch only covers other bookings", () => {
    const off = applySwitches(HUB_EMAILS, switchesWith({}));
    for (const id of ["bundle_low", "bundle_used_up"]) {
      const email = off.find((e) => e.id === id)!;
      expect(email.status, id).toBe("live");
      expect(email.switchOn, id).toBe(false);
    }
  });

  it("moves emails in and out of Not sent with their switches", () => {
    const allOn = applySwitches(
      HUB_EMAILS,
      Object.fromEntries(EMAIL_SWITCH_IDS.map((id) => [id, true])) as EmailSwitches
    );
    expect(filterHubEmails("not-sent", allOn).every((email) => email.status === "unused")).toBe(true);
    expect(filterHubEmails("client", allOn).map((email) => email.id)).toEqual(
      expect.arrayContaining(["checkin", "first_session", "portal_invite_enquiries"])
    );
  });

  it("doesn't change the catalogue itself", () => {
    applySwitches(HUB_EMAILS, switchesWith({ checkin: true }));
    expect(findHubEmail("checkin")!.status).toBe("off");
    expect(findHubEmail("checkin")!.switchOn).toBeUndefined();
  });
});

describe("sortedHubEmails", () => {
  it("puts emails sent today first, then Supabase's, then switched off, then unused", () => {
    const statuses = sortedHubEmails().map((email) => email.status);
    const firstNot = (s: string) => statuses.findIndex((x) => x !== s);
    expect(statuses.slice(0, firstNot("live")).every((s) => s === "live")).toBe(true);
    expect(statuses.slice(-3)).toEqual(["unused", "unused", "unused"]);
    expect(statuses.indexOf("supabase")).toBeLessThan(statuses.indexOf("off"));
  });
});

describe("hub email tracking", () => {
  const functionsDir = resolve(process.cwd(), "supabase/functions");
  const sentTypes = new Set<string>();
  for (const name of readdirSync(functionsDir)) {
    const file = resolve(functionsDir, name, "index.ts");
    if (!existsSync(file)) continue;
    for (const match of readFileSync(file, "utf8").matchAll(/sendHubEmail\(\s*[\w.]+,\s*["'](\w+)["']/g)) {
      sentTypes.add(match[1]);
    }
  }

  it("records every email the hub sends or has switched off, apart from portal invites (already in email_sends)", () => {
    const sendable = HUB_EMAILS.filter(
      (email) => (email.status === "live" || email.status === "off") && !email.id.startsWith("portal_invite_")
    ).map((email) => email.id);
    expect([...sentTypes].sort()).toEqual([...sendable].sort());
  });

  it("only sends through Resend from the shared helper, except portal invites and emails nothing sends", () => {
    const allowed = new Set([
      "portal-adoption-emails",
      "unpaid-session-reminders", // its [TEST] template send only
      "email-delivery-check", // its test email to Resend's test inbox, and staff alerts
      "send-booking-confirmation",
      "send-package-confirmation",
      "send-monthly-credit-summary",
    ]);
    const direct = readdirSync(functionsDir).filter((name) => {
      const file = resolve(functionsDir, name, "index.ts");
      if (!existsSync(file) || allowed.has(name)) return false;
      const source = readFileSync(file, "utf8");
      return /api\.resend\.com\/emails["'`]|\.emails\.send\(/.test(source);
    });
    expect(direct).toEqual([]);
  });

  it("recognises every live or switched-off email's subject when bringing in Resend's history", () => {
    for (const email of HUB_EMAILS) {
      if ((email.status !== "live" && email.status !== "off") || !email.render) continue;
      const expected = email.id === "booking_confirmed_referral" ? "booking_confirmed_card" : email.id;
      expect(classifySubject(email.render().subject), email.id).toBe(expected);
    }
  });
});
