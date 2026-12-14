import { describe, expect, it } from "vitest";
import { FUNNEL_THERAPIES, bookingLinkForFunnel } from "./bundleFunnel";
import { TOPICS } from "./booking/matching";

describe("bundle funnel → /book wizard", () => {
  it("only names wizard topics that exist for the session type", () => {
    for (const [slug, therapy] of Object.entries(FUNNEL_THERAPIES)) {
      if (!therapy.wizardTopic) continue;
      const ids = TOPICS[therapy.category].map((t) => t.id);
      expect(ids, slug).toContain(therapy.wizardTopic);
    }
  });

  it("links to the wizard with the session type and, for individual sessions, the topic", () => {
    expect(bookingLinkForFunnel({ category: "individual", therapy: "anxiety" })).toBe("/book?service=individual&topic=anxiety");
    expect(bookingLinkForFunnel({ category: "individual", therapy: "depression" })).toBe("/book?service=individual&topic=low-mood");
    expect(bookingLinkForFunnel({ category: "individual", therapy: "cbt" })).toBe("/book?service=individual");
    expect(bookingLinkForFunnel({ category: "individual", therapy: null })).toBe("/book?service=individual");
    expect(bookingLinkForFunnel({ category: "couples", therapy: "marriage" })).toBe("/book?service=couples");
    expect(bookingLinkForFunnel({ category: "youth", therapy: "youth" })).toBe("/book?service=youth");
  });
});
