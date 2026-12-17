import { describe, expect, it } from "vitest";
import { FETTLE_PHONE } from "../_shared/emailLayout.ts";
import { allTimesLink, slotLink } from "./logic.ts";
import {
  FIRST_SESSION_SUBJECT_PATTERN,
  FIRST_SESSION_SUBJECT_PLAIN,
  firstSessionEmail,
  formatClock,
  formatDay,
} from "./templates.ts";

const unsubscribeUrl = "https://my.fettle.ie/unsubscribe?e=sample&t=sample";
const offer = (slot: string) => ({ slot, href: slotLink(111, "individual", slot) });

function render(patch: Partial<Parameters<typeof firstSessionEmail>[0]> = {}) {
  return firstSessionEmail({
    firstName: "Jamie",
    therapistName: "Sam Taylor",
    sameTimeNextWeek: offer("2026-12-24T18:00:00+0000"),
    others: ["2026-12-19T10:00:00+0000", "2026-12-19T19:00:00+0000", "2026-12-21T09:30:00+0000"].map(offer),
    allTimesUrl: allTimesLink(111, "individual"),
    unsubscribeUrl,
    ...patch,
  });
}

describe("firstSessionEmail", () => {
  it("leads with the same time next week as the one button, then the other times by day", () => {
    const { subject, html, text } = render();
    expect(subject).toBe("Your next session with Sam");
    expect((html.match(/class="button"/g) ?? []).length).toBe(1);
    expect(html).toContain("Same time next week");
    expect(html).toContain(">Thursday 24 December, 6:00pm</a>");
    expect(html).toContain("Other times");
    expect(html).toContain("Saturday 19 December");
    expect(html).toContain(">10:00am</a>");
    expect(html).toContain(">7:00pm</a>");
    expect(html).toContain("Monday 21 December");
    expect(html).toContain(">9:30am</a>");
    expect(html).toContain("Hi Jamie, thanks for your first session with Sam.");
    expect(html).toContain("See all of Sam&rsquo;s times");
    // Every time links to the booking page with that time chosen.
    expect(html).toContain("slot=2026-12-24T18%3A00%3A00%2B0000&amp;step=slot");
    expect(html).toContain("slot=2026-12-21T09%3A30%3A00%2B0000&amp;step=slot");
    expect(text).toContain("Same time next week:\nThursday 24 December, 6:00pm: https://my.fettle.ie/book?");
    expect(text).toContain("Saturday 19 December, 7:00pm: https://my.fettle.ie/book?");
    expect(text).toContain("See all of Sam's times: https://my.fettle.ie/book?therapist=111&service=individual");
  });

  it("lists the times without a button when the same time next week isn't free", () => {
    const { html, text } = render({ sameTimeNextWeek: null });
    expect(html).not.toContain('class="button"');
    expect(html).not.toContain("Same time next week");
    expect(html).not.toContain("Other times");
    expect(html).toContain(">10:00am</a>");
    expect(text).toContain("Free times:\nSaturday 19 December, 10:00am:");
  });

  it("reads well without a name or therapist", () => {
    const { subject, html, text } = render({ firstName: null, therapistName: null });
    expect(subject).toBe(FIRST_SESSION_SUBJECT_PLAIN);
    expect(html).toContain("Thanks for your first session with us.");
    expect(html).toContain("your therapist&rsquo;s next free times");
    expect(html).toContain("See all available times");
    expect(text.startsWith("Hi,\n")).toBe(true);
  });

  it("escapes names", () => {
    const { html } = render({ firstName: "<b>Jo</b>", therapistName: "Al <i>x</i>" });
    expect(html).not.toContain("<b>Jo</b>");
    expect(html).toContain("&lt;b&gt;Jo&lt;/b&gt;");
    expect(html).not.toContain("<i>x</i>");
  });

  it("has the phone, the unsubscribe link and no em dashes, discounts or deadlines", () => {
    const { html, text } = render();
    expect(html).toContain(FETTLE_PHONE.display);
    expect(html).toContain(unsubscribeUrl.replace(/&/g, "&amp;"));
    expect(text).toContain(`Unsubscribe: ${unsubscribeUrl}`);
    for (const body of [html, text]) {
      expect(body).not.toMatch(/—|&mdash;/);
      expect(body).not.toMatch(/discount|% off|offer ends|hurry|last chance|only today/i);
    }
  });

  it("has a subject the Email page can recognise", () => {
    expect(FIRST_SESSION_SUBJECT_PATTERN.test(render().subject)).toBe(true);
    expect(FIRST_SESSION_SUBJECT_PATTERN.test(render({ therapistName: null }).subject)).toBe(true);
  });
});

describe("formatDay and formatClock", () => {
  it("show Irish time, summer and winter", () => {
    expect(formatDay("2026-12-24T18:00:00+0000")).toBe("Thursday 24 December");
    expect(formatClock("2026-12-24T18:00:00+0000")).toBe("6:00pm");
    expect(formatClock("2026-07-01T09:30:00+0100")).toBe("9:30am");
    expect(formatDay("2026-07-01T23:30:00+0000")).toBe("Thursday 2 July");
  });
});
