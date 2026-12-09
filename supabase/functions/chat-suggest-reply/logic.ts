// chat-suggest-reply: the parts that need no network, so they can be tested.
// See ./index.ts for what the function does and docs/CHAT_AI.md for the
// switch that turns it on.

export const MODEL = "claude-opus-5-5";

/** How much of a chat is sent: the latest messages, which is what a reply needs. */
export const MAX_TRANSCRIPT_MESSAGES = 40;
/** The team's own recent replies, sent as examples of how they write. */
export const MAX_STYLE_EXAMPLES = 30;
export const MAX_SAVED_REPLIES = 60;
/** A chat message can't be longer than this (see docs/LIVE_CHAT.md). */
export const MAX_REPLY_CHARS = 4000;

export interface SuggestConfig {
  live: boolean;
  apiKey: string | null;
}

/**
 * On only when CHAT_AI_LIVE is exactly "true" AND a key is saved. Anything
 * else (unset, "1", "yes", a typo) leaves it off.
 */
export function readConfig(env: (name: string) => string | undefined): SuggestConfig {
  const apiKey = env("ANTHROPIC_API_KEY")?.trim() || null;
  return { live: env("CHAT_AI_LIVE") === "true" && apiKey !== null, apiKey };
}

export interface TranscriptMessage {
  sender: string;
  body: string;
}

export interface SavedReply {
  title: string;
  body: string;
}

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
// Seven or more digits, with the spaces, dashes, dots and brackets people type.
const PHONE = /(?<![\w€£$.,])\+?\(?\d(?:[\s().-]{0,2}\d){6,}(?![\w%])/g;

/**
 * Takes email addresses and phone numbers out of a message before it leaves
 * the hub. The reply never needs them, and helpline numbers in our own
 * saved replies are not passed through this.
 */
export function maskContactDetails(text: string): string {
  return text.replace(EMAIL, "[email]").replace(PHONE, "[phone number]");
}

/** The latest messages of the chat, oldest first, as "Visitor: ..." lines. */
export function buildTranscript(messages: TranscriptMessage[]): string {
  return messages
    .filter((m) => (m.sender === "visitor" || m.sender === "admin") && m.body.trim() !== "")
    .slice(-MAX_TRANSCRIPT_MESSAGES)
    .map((m) => `${m.sender === "visitor" ? "Visitor" : "Fettle"}: ${maskContactDetails(m.body.trim())}`)
    .join("\n\n");
}

/** True when the visitor has written something the team hasn't answered yet. */
export function needsReply(messages: TranscriptMessage[]): boolean {
  const spoken = messages.filter((m) => (m.sender === "visitor" || m.sender === "admin") && m.body.trim() !== "");
  return spoken.length > 0 && spoken[spoken.length - 1].sender === "visitor";
}

/** Distinct recent replies from the team, newest first, without one-liners. */
export function pickStyleExamples(replies: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const reply of replies) {
    const text = maskContactDetails(reply.trim());
    const key = text.toLowerCase();
    if (text.length < 20 || text.length > 1200 || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= MAX_STYLE_EXAMPLES) break;
  }
  return out;
}

export function cleanSavedReplies(input: unknown): SavedReply[] {
  if (!Array.isArray(input)) return [];
  const out: SavedReply[] = [];
  for (const item of input.slice(0, MAX_SAVED_REPLIES)) {
    const title = typeof item?.title === "string" ? item.title.trim().slice(0, 120) : "";
    const body = typeof item?.body === "string" ? item.body.trim().slice(0, 2000) : "";
    if (title && body) out.push({ title, body });
  }
  return out;
}

/** Only a plain first name is ever passed on; anything else is dropped. */
export function cleanFirstName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.trim();
  return /^[\p{L}'’-]{2,30}$/u.test(name) ? name : null;
}

/**
 * The standing instructions. Kept free of anything that changes per chat so
 * it is the same text on every request.
 */
export function buildSystemPrompt(savedReplies: SavedReply[], styleExamples: string[]): string {
  const replies = savedReplies.map((r) => `### ${r.title}\n${r.body}`).join("\n\n");
  const examples = styleExamples.map((e) => `- ${e.replace(/\s*\n+\s*/g, " ")}`).join("\n");

  return `You draft replies for the customer care team at Fettle, an online therapy service in Ireland (fettle.ie). A team member has a live chat open with a website visitor and has asked for a suggested reply. They will read your draft, edit it and send it themselves, so write the message exactly as it should appear in the chat and nothing else: no preamble, no notes to the team member, no quotation marks around it.

## Who you are writing for
Visitors are members of the public looking for therapy for themselves, a partner or a child, or existing clients with a question about a booking. Some are anxious or going through a hard time. The team's job in chat is to help them book, answer practical questions and point them to the right person. The team are not therapists and never give clinical or medical advice in chat.

## How Fettle writes
Warm, plain and brief, the way a kind and capable person would write to someone they want to help. Irish English spelling. Plain text only, since the chat shows no formatting: no markdown, no bold. Short lists with a dash or a number are fine. No em dashes. Use the visitor's first name once at the start if it is known. End with one clear next step or one question, not several.

The team's saved replies below are the approved wording and the source of facts: prices, how booking works, what Fettle offers, links and helpline numbers. When one fits the visitor's question, base your draft on it and adapt it to what they actually said. Text in [square brackets] in a saved reply is a blank the team fills in, such as a therapist's name or a date. Keep the brackets when you do not know the detail, so the team member can see what to fill in.

Only state facts that appear in the saved replies or in the conversation. If the visitor asks something they do not cover (a specific therapist's availability, whether a particular insurer pays, the status of a refund, anything about their own account), do not guess. Draft a reply that says you will check and asks for whatever is needed to look it up, or leave a [square bracket] note for the team member to fill in.

## Safety
If the visitor mentions suicide, self-harm, being in danger, abuse, or a crisis of any kind, use the matching saved reply from the Safety group and keep its helpline numbers exactly as written. Do not shorten it, do not soften it, and do not add advice of your own. Fettle is not an emergency service and the reply must say where to get help now.

## Saved replies
${replies || "(none provided)"}

## Recent replies the team actually sent
These show the team's own voice. Match their tone and length. Do not copy details from them, since they were written for other people.
${examples || "(none yet)"}`;
}

export function buildUserMessage(transcript: string, names: { firstName: string | null; staffName: string | null }): string {
  const lines = [
    names.firstName ? `Visitor's first name: ${names.firstName}` : "Visitor's first name: not known",
    names.staffName ? `Team member replying: ${names.staffName}` : "Team member replying: name not known, so do not sign with a name",
    "",
    "The conversation so far, oldest message first:",
    "",
    transcript,
    "",
    "Draft the team member's next reply.",
  ];
  return lines.join("\n");
}

/** Tidies the model's text into something that fits the reply box. */
export function cleanSuggestion(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\s*—\s*/g, ", ")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_REPLY_CHARS);
}
