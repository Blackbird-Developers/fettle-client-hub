import { describe, expect, it } from "vitest";
import { parseCheckinResponse } from "./logic.ts";

const t = "C".repeat(32);

describe("parseCheckinResponse", () => {
  it("accepts book and times without a reason", () => {
    expect(parseCheckinResponse({ t, c: "book" })).toEqual({ token: t, choice: "book", reason: null });
    expect(parseCheckinResponse({ t, c: "times", reason: null })).toEqual({ token: t, choice: "times", reason: null });
  });

  it("records stop only with a reason, so a link scanner opening the link records nothing", () => {
    expect(parseCheckinResponse({ t, c: "stop" })).toBeNull();
    expect(parseCheckinResponse({ t, c: "stop", reason: "timing" })).toEqual({ token: t, choice: "stop", reason: "timing" });
  });

  it("refuses anything else", () => {
    expect(parseCheckinResponse(null)).toBeNull();
    expect(parseCheckinResponse("text")).toBeNull();
    expect(parseCheckinResponse({ t: "short", c: "book" })).toBeNull();
    expect(parseCheckinResponse({ t, c: "cancel" })).toBeNull();
    expect(parseCheckinResponse({ t, c: "stop", reason: "because" })).toBeNull();
    expect(parseCheckinResponse({ t, c: "book", reason: "timing" })).toBeNull();
  });
});
