import { describe, expect, it } from "vitest";
import { CHAT_MACROS, MACRO_GROUPS, fillMacro, firstNameOf, searchMacros } from "./chatMacros";

describe("the saved replies", () => {
  it("have unique ids, a known group and fit in one chat message", () => {
    expect(new Set(CHAT_MACROS.map((m) => m.id)).size).toBe(CHAT_MACROS.length);
    for (const macro of CHAT_MACROS) {
      expect(MACRO_GROUPS).toContain(macro.group);
      expect(macro.title.trim()).not.toBe("");
      expect(macro.body.length).toBeLessThanOrEqual(2000);
    }
  });

  it("are plain text with no em dashes or markdown", () => {
    for (const macro of CHAT_MACROS) {
      expect(macro.body).not.toMatch(/—|\*\*|^#/m);
    }
  });

  it("leave no placeholder behind, with or without names", () => {
    for (const macro of CHAT_MACROS) {
      expect(fillMacro(macro.body, { firstName: "Aoife", myName: "Alex" })).not.toMatch(/[{}]/);
      const bare = fillMacro(macro.body, {});
      expect(bare).not.toMatch(/[{}]/);
      expect(bare).not.toMatch(/ ,| \.|Hi ,|^,|,,/);
      expect(bare.charAt(0)).toBe(bare.charAt(0).toUpperCase());
    }
  });
});

describe("fillMacro", () => {
  const greeting = "Hi {first_name}, {my_name} here from Fettle. How can I help today?";

  it("fills both names", () => {
    expect(fillMacro(greeting, { firstName: "Aoife", myName: "Alex" })).toBe("Hi Aoife, Alex here from Fettle. How can I help today?");
  });

  it("tidies the sentence when a name is missing", () => {
    expect(fillMacro(greeting, { myName: "Alex" })).toBe("Hi, Alex here from Fettle. How can I help today?");
    expect(fillMacro(greeting, { firstName: "Aoife" })).toBe("Hi Aoife, thanks for getting in touch with Fettle. How can I help today?");
    expect(fillMacro("You are very welcome, {first_name}. Take care.", {})).toBe("You are very welcome. Take care.");
    expect(fillMacro("{first_name}, I am glad you told us.", {})).toBe("I am glad you told us.");
    expect(fillMacro("Thanks {first_name}. Based on that", {})).toBe("Thanks. Based on that");
  });
});

describe("firstNameOf", () => {
  it("takes a tidy first name from what the visitor typed", () => {
    expect(firstNameOf("aoife byrne")).toBe("Aoife");
    expect(firstNameOf("  SEÁN ")).toBe("Seán");
    expect(firstNameOf("x")).toBeNull();
    expect(firstNameOf("0871234567")).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});

describe("searchMacros", () => {
  it("returns everything for an empty search", () => {
    expect(searchMacros("  ")).toHaveLength(CHAT_MACROS.length);
  });

  it("matches on title and on the text, every word", () => {
    expect(searchMacros("receipt").map((m) => m.id)).toContain("receipt");
    expect(searchMacros("klarna").map((m) => m.id)).toEqual(expect.arrayContaining(["affordable", "assessment"]));
    expect(searchMacros("klarna assessment").map((m) => m.id)).toEqual(["assessment"]);
    expect(searchMacros("zzzz")).toEqual([]);
  });
});
