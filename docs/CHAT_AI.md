# Suggested replies in the Inbox (Claude)

Built 9 Dec 2026. **Switched off.** Nothing is sent to Anthropic and the Inbox looks exactly as before until the two steps under "Switching it on" are done.

## What it does

When it is on, the Inbox reply box gets a **Suggest** button beside **Saved replies**. Pressing it asks Claude for a draft answer to the visitor's latest message. The draft lands in the reply box. Staff read it, change it and press Send themselves. Nothing is ever sent to a visitor automatically.

The draft is written from three things:

1. The latest messages in that chat (up to 40).
2. The team's saved replies (`src/lib/chatMacros.ts`): the approved wording, prices, links and helpline numbers. Claude is told to state no fact that is not in them or in the chat, and to leave a [square bracket] blank for anything it does not know.
3. Up to 30 of the team's own recent replies from other chats, as examples of how the team writes. This is how it picks up the team's language: every new reply the team sends becomes an example for later drafts. Nothing is trained or stored at Anthropic for this; the examples are read fresh from the hub each time.

For anything about suicide, self-harm, danger or abuse, Claude is told to use the matching Safety saved reply with its helpline numbers unchanged.

## What leaves the hub

Sent to Anthropic, only when someone presses Suggest:

- The text of the latest messages in that chat.
- The visitor's first name, if they gave a plain one.
- The first name of the team member replying.
- The saved replies and a sample of the team's recent replies.

Email addresses and phone numbers written inside messages are replaced with `[email]` and `[phone number]` before sending. Never sent: the visitor's email, phone, surname, the page they were on, or anything from their account or bookings.

Chat messages can still contain personal and health details in the visitor's own words. That is why this needs the product owner's yes before it is switched on, and why the privacy notice for the chat should mention it.

## Switching it on

Both are needed. Either one alone leaves it off.

1. In Supabase, Edge Functions, Secrets: add `ANTHROPIC_API_KEY` with a key from Fettle's own Anthropic account (console.anthropic.com). Never paste the key into chat, email or code.
2. Add the secret `CHAT_AI_LIVE` with the value `true`.

The function must be deployed once: `supabase functions deploy chat-suggest-reply`. Deploying it does not switch it on.

To switch it off again, delete `CHAT_AI_LIVE` (or set it to anything other than `true`). The button disappears within ten minutes, or at the next page reload.

## Cost

Model: Claude Opus 5.5 (`claude-opus-5-5`), at low effort. A draft is roughly 6,000 tokens in and a few hundred out, about 3 cent each; repeat presses within five minutes are cheaper because the instructions are cached. At the current chat volume (about 40 chats in three weeks) that is well under 5 euro a month.

If the model declines a request, the API retries once on another Claude model in the same call (server-side fallback). If that also declines, staff see "No suggestion this time".

## Where the code is

- `supabase/functions/chat-suggest-reply/index.ts`: the function. Admin only.
- `supabase/functions/chat-suggest-reply/logic.ts`: the instructions, masking and the on/off rule, with tests.
- `src/hooks/useChatSuggest.ts`, `src/components/admin/inbox/SuggestReplyButton.tsx`: the button.

Logs hold counts only (messages in, characters out, tokens), never chat text.
