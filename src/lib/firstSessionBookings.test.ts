import { describe, expect, it } from "vitest";
import {
  type FirstSessionBookings,
  bookingFigures,
  bookingLines,
  parseFirstSessionBookings,
  taggedFromLabel,
} from "./firstSessionBookings";

// Made-up figures only.
const figures = (over: Partial<FirstSessionBookings> = {}): FirstSessionBookings => ({
  email: { clients: 40, booked: 22, waiting: 5, viaLinks: 9, sameTherapist: 20, untagged: 0 },
  holdout: { clients: 32, booked: 13, waiting: 4 },
  failed: 0,
  outcomeDays: 30,
  linksTaggedFrom: "2026-12-19",
  minToCompare: 30,
  dataAsOf: "2026-12-19T07:30:00.000Z",
  ...over,
});

describe("parseFirstSessionBookings", () => {
  it("accepts the function's answer", () => {
    expect(parseFirstSessionBookings(JSON.parse(JSON.stringify(figures())))).toEqual(figures());
  });

  it("refuses anything else", () => {
    expect(parseFirstSessionBookings(null)).toBeNull();
    expect(parseFirstSessionBookings({ ...figures(), email: { ...figures().email, booked: "2" } })).toBeNull();
    expect(parseFirstSessionBookings({ ...figures(), holdout: undefined })).toBeNull();
    expect(parseFirstSessionBookings({ ...figures(), linksTaggedFrom: "soon" })).toBeNull();
    expect(parseFirstSessionBookings({ ...figures(), failed: -1 })).toBeNull();
  });

  it("drops a date it can't read", () => {
    expect(parseFirstSessionBookings({ ...figures(), dataAsOf: "never" })?.dataAsOf).toBeNull();
  });
});

describe("booking figures", () => {
  it("gives the four figures", () => {
    expect(bookingFigures(figures())).toEqual([
      { label: "Booked again", value: "22", hint: "55% of 40 people so far" },
      { label: "Through the email", value: "9", hint: "booked from a link in the email" },
      { label: "Same therapist", value: "20", hint: "as their first session" },
      { label: "Without the email", value: "41%", hint: "13 of 32 people booked again so far" },
    ]);
  });

  it("compares the groups once both are big enough", () => {
    const lines = bookingLines(figures());
    expect(lines).toContain("5 people who got it are still inside their 30 days.");
    expect(lines).toContain(
      "With the email 55% booked again, without it 41%: +14 points. That gap is what the email made happen; the rest would have booked anyway.",
    );
  });

  it("waits for enough people before comparing", () => {
    const lines = bookingLines(figures({ holdout: { clients: 3, booked: 1, waiting: 2 } }));
    expect(lines.some((line) => line.startsWith("With the email"))).toBe(false);
    expect(lines).toContain(
      "Some people would have booked anyway. The 1 in 5 who get no email show how many: once each group has 30 people (about 8 weeks), the gap between them is what the email made happen.",
    );
  });

  it("explains emails sent before the links were tagged, and failed sends", () => {
    const lines = bookingLines(figures({ email: { ...figures().email, untagged: 2 }, failed: 1 }));
    expect(lines).toContain(
      `"Through the email" counts emails sent from 19 Dec 2026. The links in the 2 sent before then weren't tagged, so those bookings can't be traced to them.`,
    );
    expect(lines).toContain("1 more wasn't sent, so isn't counted.");
    const allOld = bookingFigures(figures({ email: { ...figures().email, untagged: 40 } }));
    expect(allOld[1].hint).toBe("counted for emails from 19 Dec 2026");
  });

  it("says when no one has had the email", () => {
    const empty = figures({ email: { clients: 0, booked: 0, waiting: 0, viaLinks: 0, sameTherapist: 0, untagged: 0 } });
    expect(bookingLines(empty)[0]).toBe("No one has been sent this email in these dates yet.");
    expect(bookingFigures(empty)[0].hint).toBe("no one in these dates yet");
  });

  it("writes the tagging date", () => {
    expect(taggedFromLabel("2026-12-19")).toBe("19 Dec 2026");
  });
});
