import { describe, expect, it } from "vitest";
import { lowCreditEmail } from "../book-with-package/templates";
import { creditsDepletedEmail } from "../send-credits-depleted/templates";
import { reminderEmailHtml } from "../unpaid-session-reminders/templates";
import { buttonBlock, contactFooter, detailsBlock, emailLayout, emailLink, messageBlock } from "./emailLayout";

const base = { title: "T", preview: "P", heading: "H", blocks: [], footer: contactFooter() };

describe("emailLayout", () => {
  it("puts the inbox preview, heading and blocks in order", () => {
    const html = emailLayout({ ...base, preview: "Preview line", intro: "Intro line", blocks: ["<!-- one -->", "<!-- two -->"] });
    const at = ["Preview line", "fettle-logo.png", ">H</div>", "Intro line", "<!-- one -->", "<!-- two -->", "hello@fettle.ie"].map(
      (part) => html.indexOf(part),
    );
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("leaves no empty line when there's no intro", () => {
    expect(emailLayout(base)).not.toContain("padding-top:8px;\"></div>");
  });

  it("escapes button and link addresses", () => {
    expect(buttonBlock("Go", 'https://x.ie/?a=1&b="2"')).toContain('href="https://x.ie/?a=1&amp;b=&quot;2&quot;"');
    expect(emailLink("https://x.ie/?a=1&b=2", "x")).toContain('href="https://x.ie/?a=1&amp;b=2"');
  });

  it("draws a line under every fact except the last", () => {
    const html = detailsBlock([["A", "1"], ["B", "2"], ["C", "3"]]);
    expect(html.match(/border-bottom:1px/g)).toHaveLength(2);
  });

  it("keeps the line breaks in a message", () => {
    expect(messageBlock("one\ntwo")).toContain("white-space:pre-wrap");
    expect(messageBlock("one\ntwo")).toContain(">one\ntwo</td>");
  });
});

describe("names in the emails that share the layout", () => {
  const name = "<b>Al</b>";
  const session = {
    id: 1, type: "Individual <i>Therapy</i>", therapist: "Sam & Co", datetime: "2026-12-18T18:00:00Z",
    price: "95.00", daysBefore: 2, firstName: name,
  };

  it("are escaped", () => {
    const emails = [
      lowCreditEmail({ firstName: name, packageName: "5 <u>Session</u> Bundle", remainingSessions: 1 }).html,
      creditsDepletedEmail({ firstName: name, packageName: "5 <u>Session</u> Bundle", totalSessionsCompleted: 5 }).html,
      reminderEmailHtml(name, [session]),
    ];
    for (const html of emails) {
      expect(html).toContain("&lt;b&gt;Al&lt;/b&gt;");
      expect(html).not.toMatch(/<b>Al|<u>Session|<i>Therapy|Sam & Co/);
    }
  });

  it("fall back to a plain greeting", () => {
    expect(reminderEmailHtml("", [session])).toContain("Hi there, your upcoming session hasn&rsquo;t been paid for yet.");
  });
});

describe("the bundle emails", () => {
  it("count one session in the singular", () => {
    const one = lowCreditEmail({ firstName: "Al", packageName: "5 Session Bundle", remainingSessions: 1 });
    expect(one.subject).toBe("Only 1 Session Remaining in Your Package");
    expect(one.html).toContain("You have 1 session left, Al");
  });

  it("make no claim that credits never expire, as bundles have an expiry date", () => {
    const { html } = creditsDepletedEmail({ firstName: "Al", packageName: "5 Session Bundle", totalSessionsCompleted: 5 });
    expect(html).not.toMatch(/never expire|save up to/i);
  });
});

describe("the payment reminder", () => {
  it("gives each session its own card, with one button", () => {
    const at = (datetime: string, therapist: string) => ({
      id: 1, type: "Individual Therapy", therapist, datetime, price: "95.00", daysBefore: 2, firstName: "Al",
    });
    const html = reminderEmailHtml("Al", [at("2026-12-18T18:00:00Z", "Sam Taylor"), at("2026-12-19T10:00:00Z", "")]);
    expect(html.match(/Amount due/g)).toHaveLength(2);
    expect(html.match(/>Therapist</g)).toHaveLength(1);
    expect(html.match(/class="button"/g)).toHaveLength(1);
    expect(html).toContain("6:00pm GMT");
    expect(html).toContain("sessions haven&rsquo;t been paid for yet");
    expect(html).toContain("Pay for your sessions");
  });
});
