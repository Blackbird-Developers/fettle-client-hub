import { describe, expect, it } from "vitest";
import {
  MAX_REPLY_CHARS,
  MAX_STYLE_EXAMPLES,
  MAX_TRANSCRIPT_MESSAGES,
  buildSystemPrompt,
  buildTranscript,
  buildUserMessage,
  cleanFirstName,
  cleanSavedReplies,
  cleanSuggestion,
  maskContactDetails,
  needsReply,
  pickStyleExamples,
  readConfig,
} from "./logic.ts";

const env = (values: Record<string, string>) => (name: string) => values[name];

describe("readConfig", () => {
  it("is off unless the switch is exactly true and a key is saved", () => {
    expect(readConfig(env({})).live).toBe(false);
    expect(readConfig(env({ CHAT_AI_LIVE: "true" })).live).toBe(false);
    expect(readConfig(env({ ANTHROPIC_API_KEY: "k" })).live).toBe(false);
    expect(readConfig(env({ CHAT_AI_LIVE: "TRUE", ANTHROPIC_API_KEY: "k" })).live).toBe(false);
    expect(readConfig(env({ CHAT_AI_LIVE: "1", ANTHROPIC_API_KEY: "k" })).live).toBe(false);
    expect(readConfig(env({ CHAT_AI_LIVE: "true", ANTHROPIC_API_KEY: "  " })).live).toBe(false);
    expect(readConfig(env({ CHAT_AI_LIVE: "true", ANTHROPIC_API_KEY: "k" })).live).toBe(true);
  });
});

describe("maskContactDetails", () => {
  it("takes out emails and phone numbers", () => {
    expect(maskContactDetails("I'm at aoife.b@example.com or 087 123 4567")).toBe("I'm at [email] or [phone number]");
    expect(maskContactDetails("call +353 (0)1 912-5688 please")).toBe("call [phone number] please");
  });

  it("leaves prices, dates and times alone", () => {
    const text = "6 sessions for €528, on 12 December at 10:30, 90 minutes";
    expect(maskContactDetails(text)).toBe(text);
    expect(maskContactDetails("€271.50 for 3")).toBe("€271.50 for 3");
  });
});

describe("buildTranscript", () => {
  it("labels each side, skips system notes and keeps only the latest messages", () => {
    const messages = [
      { sender: "system", body: "Chat started" },
      { sender: "visitor", body: " Hi, my number is 0871234567 " },
      { sender: "admin", body: "Hi there" },
    ];
    expect(buildTranscript(messages)).toBe("Visitor: Hi, my number is [phone number]\n\nFettle: Hi there");

    const long = Array.from({ length: MAX_TRANSCRIPT_MESSAGES + 5 }, (_, i) => ({ sender: "visitor", body: `m${i}` }));
    const lines = buildTranscript(long).split("\n\n");
    expect(lines).toHaveLength(MAX_TRANSCRIPT_MESSAGES);
    expect(lines[0]).toBe("Visitor: m5");
  });
});

describe("needsReply", () => {
  it("is true only when the visitor spoke last", () => {
    expect(needsReply([])).toBe(false);
    expect(needsReply([{ sender: "visitor", body: "Hi" }])).toBe(true);
    expect(needsReply([{ sender: "visitor", body: "Hi" }, { sender: "admin", body: "Hello" }])).toBe(false);
    expect(needsReply([{ sender: "visitor", body: "Hi" }, { sender: "system", body: "Assigned" }])).toBe(true);
  });
});

describe("pickStyleExamples", () => {
  it("drops one-liners and repeats, masks contact details and caps the number", () => {
    const picked = pickStyleExamples([
      "Thanks!",
      "Hi Aoife, I have emailed you at a@b.ie with the details.",
      "hi aoife, i have emailed you at a@b.ie with the details.",
    ]);
    expect(picked).toEqual(["Hi Aoife, I have emailed you at [email] with the details."]);

    const many = Array.from({ length: 80 }, (_, i) => `A reply that is long enough to keep, number ${i}`);
    expect(pickStyleExamples(many)).toHaveLength(MAX_STYLE_EXAMPLES);
  });
});

describe("what the page may pass in", () => {
  it("keeps only well-formed saved replies", () => {
    expect(cleanSavedReplies("nope")).toEqual([]);
    expect(cleanSavedReplies([{ title: " Prices ", body: " €95 " }, { title: "", body: "x" }, null, { title: 1 }])).toEqual([
      { title: "Prices", body: "€95" },
    ]);
  });

  it("keeps only a plain first name", () => {
    expect(cleanFirstName("Seán")).toBe("Seán");
    expect(cleanFirstName("a@b.ie")).toBeNull();
    expect(cleanFirstName("0871234567")).toBeNull();
    expect(cleanFirstName(undefined)).toBeNull();
  });
});

describe("the prompt", () => {
  const system = buildSystemPrompt([{ title: "Safety: Crisis", body: "Samaritans, free, any time: 116 123" }], ["Hi, happy to help with that."]);

  it("carries the saved replies and the team's examples", () => {
    expect(system).toContain("### Safety: Crisis\nSamaritans, free, any time: 116 123");
    expect(system).toContain("- Hi, happy to help with that.");
  });

  it("is the same text for every chat, so it can be cached", () => {
    expect(buildSystemPrompt([{ title: "Safety: Crisis", body: "Samaritans, free, any time: 116 123" }], ["Hi, happy to help with that."])).toBe(system);
    expect(system).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("puts the names and the chat in the user message", () => {
    const message = buildUserMessage("Visitor: Hi", { firstName: "Aoife", staffName: null });
    expect(message).toContain("Visitor's first name: Aoife");
    expect(message).toContain("do not sign with a name");
    expect(message).toContain("Visitor: Hi");
  });
});

describe("cleanSuggestion", () => {
  it("makes the draft plain text that fits a chat message", () => {
    expect(cleanSuggestion("  Hi Aoife — **thanks**.\r\n\n\n\nBye  ")).toBe("Hi Aoife, thanks.\n\nBye");
    expect(cleanSuggestion("x".repeat(MAX_REPLY_CHARS + 50))).toHaveLength(MAX_REPLY_CHARS);
  });
});
