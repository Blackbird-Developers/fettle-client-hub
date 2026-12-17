import { describe, expect, it } from "vitest";
import { checkDomain, checkSends, runResult } from "./logic";
import { alertEmail, CHECK_TAG, testEmail } from "./templates";

const at = new Date("2026-12-17T10:30:00Z");

describe("testEmail", () => {
  it("goes to Resend's test inbox only", () => {
    const email = testEmail(at);
    expect(email.to).toEqual(["delivered@resend.dev"]);
    expect(email.from).toBe("Fettle Delivery Check <noreply@notifications.fettle.ie>");
    expect(email.subject).toMatch(/^\[Delivery check\] /);
  });

  it("isn't tagged as a hub email, so the webhook ignores it", () => {
    expect(CHECK_TAG.name).not.toBe("hub_type");
  });
});

describe("alertEmail", () => {
  it("lists every check and links to the page", () => {
    const run = runResult([
      checkSends([{ type: "receipt", state: "refused", delivered: false, bounced: false, complained: false, resendId: null }], new Map()),
      checkDomain({ checked: true, status: "verified" }),
    ]);
    const email = alertEmail(run, at, ["ops@example.com"]);
    expect(email.to).toEqual(["ops@example.com"]);
    expect(email.subject).toBe("Email delivery check found a problem");
    expect(email.text).toContain("Emails sent in the last 24 hours: Problem. 0 of 1 email delivered: 1 email refused by Resend.");
    expect(email.text).toContain("Sending domain: OK.");
    expect(email.text).toContain("https://my.fettle.ie/admin/email/delivery");
    expect(email.html).toContain("https://my.fettle.ie/admin/email/delivery");
    expect(email.html).not.toMatch(/—/);
  });
});
