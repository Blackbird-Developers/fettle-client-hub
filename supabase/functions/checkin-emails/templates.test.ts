import { describe, expect, it } from "vitest";
import { FETTLE_PHONE } from "../_shared/emailLayout.ts";
import { checkinLinks } from "./logic.ts";
import { CHECKIN_SUBJECT, checkinEmail, therapistShortName } from "./templates.ts";

const token = "B".repeat(32);
const unsubscribeUrl = "https://my.fettle.ie/unsubscribe?e=sample&t=sample";

function render(patch: Partial<Parameters<typeof checkinEmail>[0]> = {}) {
  return checkinEmail({
    firstName: "Jamie",
    therapistName: "Sam Taylor",
    links: checkinLinks(token, { calendarId: 111, service: "individual", therapistBookable: true }),
    unsubscribeUrl,
    ...patch,
  });
}

describe("checkinEmail", () => {
  it("offers booking with the same therapist as the one button, then other times and stopping", () => {
    const { subject, html, text } = render();
    expect(subject).toBe(CHECKIN_SUBJECT);
    expect((html.match(/class="button"/g) ?? []).length).toBe(1);
    expect(html).toContain(">Book with Sam</a>");
    expect(html).toContain("c=book&amp;therapist=111");
    expect(html).toContain("See all available times");
    expect(html).toContain("Let us know in one click");
    expect(text).toContain("c=book&therapist=111");
    expect(text).toContain("c=times");
    expect(text).toContain("c=stop");
  });

  it("falls back to available times when the therapist can't be booked", () => {
    const { html, text } = render({
      links: checkinLinks(token, { calendarId: 111, service: "individual", therapistBookable: false }),
    });
    expect(html).toContain(">See available times</a>");
    expect(html).not.toContain("Book with");
    expect(html).not.toContain("c=book");
    expect(text).not.toContain("c=book");
  });

  it("reads well without a first name or therapist", () => {
    const { html, text } = render({ firstName: null, therapistName: null });
    expect(html).toContain(">Checking in</div>");
    expect(html).toContain("your last session with us");
    expect(text.startsWith("Hi,\n")).toBe(true);
  });

  it("escapes names", () => {
    const { html } = render({ firstName: "<b>Jo</b>", therapistName: "Ann & Co" });
    expect(html).toContain("Checking in, &lt;b&gt;Jo&lt;/b&gt;");
    expect(html).toContain("Book with Ann</a>");
    expect(html).not.toContain("<b>Jo</b>");
  });

  it("gives Fettle's phone number, an unsubscribe link and no em dashes", () => {
    const { html, text } = render();
    expect(html).toContain(`href="${FETTLE_PHONE.href}"`);
    expect(text).toContain(FETTLE_PHONE.display);
    expect(html).toContain('href="https://my.fettle.ie/unsubscribe?e=sample&amp;t=sample"');
    expect(text).toContain(unsubscribeUrl);
    expect(`${html}\n${text}`).not.toContain("—");
  });

  it("describes the service without discounts, deadlines or talk of the reader's condition", () => {
    const { html, text } = render();
    const words = `${html}\n${text}`.toLowerCase();
    for (const word of ["discount", "offer ends", "hurry", "last chance", "% off", "anxiety", "depression", "struggl", "symptom", "feeling"]) {
      expect(words, word).not.toContain(word);
    }
  });
});

describe("therapistShortName", () => {
  it("uses a first name, but keeps a title with the full name", () => {
    expect(therapistShortName("Sam Taylor")).toBe("Sam");
    expect(therapistShortName("Dr. Anne Byrne")).toBe("Dr. Anne Byrne");
    expect(therapistShortName("  ")).toBeNull();
    expect(therapistShortName(null)).toBeNull();
  });
});
