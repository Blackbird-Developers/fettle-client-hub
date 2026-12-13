import { describe, expect, it } from "vitest";
import { buildSetupEmail, namesFromCalendar, parseLinkInput, parseUnlinkInput } from "./logic.ts";

describe("parseLinkInput", () => {
  it("normalises the email and keeps the calendar", () => {
    expect(parseLinkInput({ email: " Sam@Example.COM ", calendarId: "123", calendarName: " Sam Example " })).toEqual({
      ok: true,
      value: { email: "sam@example.com", calendarId: 123, calendarName: "Sam Example" },
    });
  });
  it("rejects a missing email or calendar", () => {
    expect(parseLinkInput({ email: "not-an-email", calendarId: 1 }).ok).toBe(false);
    expect(parseLinkInput({ email: "sam@example.com", calendarId: 0 }).ok).toBe(false);
    expect(parseLinkInput({ email: "sam@example.com", calendarId: "abc" }).ok).toBe(false);
    expect(parseLinkInput(null).ok).toBe(false);
  });
});

describe("parseUnlinkInput", () => {
  it("accepts a UUID only", () => {
    expect(parseUnlinkInput({ userId: "0f8fad5b-d9cb-469f-a165-70867728950e" }).ok).toBe(true);
    expect(parseUnlinkInput({ userId: "1; drop table" }).ok).toBe(false);
    expect(parseUnlinkInput({}).ok).toBe(false);
  });
});

describe("namesFromCalendar", () => {
  it("drops titles and bracketed notes", () => {
    expect(namesFromCalendar("Dr. Sam Example (Psychologist)")).toEqual({ first_name: "Sam", last_name: "Example" });
    expect(namesFromCalendar("Alex")).toEqual({ first_name: "Alex", last_name: "" });
    expect(namesFromCalendar("  ")).toBeNull();
  });
});

describe("buildSetupEmail", () => {
  it("greets by name, escapes the link and avoids em dashes", () => {
    const email = buildSetupEmail({ firstName: "Sam <b>", link: "https://example.com/?a=1&b=2" });
    expect(email.subject).toBe("Your Fettle therapist area is ready");
    expect(email.html).toContain("Hi Sam &lt;b&gt;,");
    expect(email.html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(email.html).not.toContain("—");
  });
  it("falls back to a plain greeting", () => {
    expect(buildSetupEmail({ firstName: null, link: "https://x" }).html).toContain("<p style=\"margin:0 0 16px;font-size:16px;\">Hi,</p>");
  });
});
