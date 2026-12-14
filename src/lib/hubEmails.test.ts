import { describe, expect, it } from "vitest";
import { HUB_EMAIL_TYPES } from "../../supabase/functions/_shared/emailTypes.ts";
import { HUB_EMAILS, filterHubEmails, findHubEmail, sortedHubEmails } from "./hubEmails";

const copyOf = (email: (typeof HUB_EMAILS)[number]) =>
  [email.name, email.trigger, email.record, email.subjectPattern, email.to ?? "", ...(email.notes ?? [])].join("\n");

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
      ["we_miss_you", "unused"],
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

  it("writes the page's own copy without em dashes", () => {
    for (const email of HUB_EMAILS) expect(copyOf(email), email.id).not.toContain("—");
  });
});

describe("filterHubEmails", () => {
  it("counts each audience's emails that go out, and the ones that don't", () => {
    const counts = Object.fromEntries(
      (["all", "client", "visitor", "staff", "therapist", "not-sent"] as const).map((f) => [f, filterHubEmails(f).length])
    );
    expect(counts).toEqual({ all: 19, client: 10, visitor: 1, staff: 2, therapist: 1, "not-sent": 5 });
  });
});

describe("sortedHubEmails", () => {
  it("puts emails sent today first, then Supabase's, then switched off, then unused", () => {
    const statuses = sortedHubEmails().map((email) => email.status);
    const firstNot = (s: string) => statuses.findIndex((x) => x !== s);
    expect(statuses.slice(0, firstNot("live")).every((s) => s === "live")).toBe(true);
    expect(statuses.slice(-4)).toEqual(["unused", "unused", "unused", "unused"]);
    expect(statuses.indexOf("supabase")).toBeLessThan(statuses.indexOf("off"));
  });
});
