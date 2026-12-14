import { describe, expect, it } from "vitest";
import { helpArticles } from "./helpArticles";

// Client copy rule: British English, no em dashes.
describe("help articles copy", () => {
  it("has no em dashes", () => {
    const withDashes = helpArticles
      .filter((article) => JSON.stringify(article).includes("—"))
      .map((article) => article.slug);
    expect(withDashes).toEqual([]);
  });
});
