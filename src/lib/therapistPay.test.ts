import { describe, expect, it } from "vitest";
import { STANDARD_RATES, parsePayInput, parseTherapistPayRows, sortTherapists, tierLabel } from "./therapistPay";

describe("parseTherapistPayRows", () => {
  it("reads the RPC rows, with null pay as not set", () => {
    expect(parseTherapistPayRows([[1, " Ann ", 100, 12, "50.00"], [2, "Bob", null, 0, null], ["x"]])).toEqual([
      { calendarId: 1, name: "Ann", lastSession: 100, recentSessions: 12, pay: 50 },
      { calendarId: 2, name: "Bob", lastSession: null, recentSessions: 0, pay: null },
    ]);
  });
});

describe("sortTherapists", () => {
  it("puts current therapists first, then by name", () => {
    const rows = parseTherapistPayRows([[1, "Zoe", 1, 0, null], [2, "Bea", 1, 5, null], [3, "Al", 1, 3, null]]);
    expect(sortTherapists(rows).map((r) => r.name)).toEqual(["Al", "Bea", "Zoe"]);
  });
});

describe("parsePayInput", () => {
  it("accepts euros and rejects anything else", () => {
    expect(parsePayInput("45")).toBe(45);
    expect(parsePayInput("€47.50")).toBe(47.5);
    expect(parsePayInput("")).toBe("Enter an amount");
    expect(parsePayInput("4x")).toMatch(/number/);
    expect(parsePayInput("47.555")).toMatch(/number/);
    expect(parsePayInput("20000")).toMatch(/high/);
  });
});

describe("tierLabel", () => {
  it("labels the standard tiers", () => {
    expect(STANDARD_RATES.map(tierLabel)).toEqual(["Sessions 1–3", "Sessions 4–7", "Sessions 8+"]);
  });
});
