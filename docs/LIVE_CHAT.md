# Live chat

Visitors on fettle.ie chat through a floating widget. Staff answer from **Admin → Inbox** (`/admin/inbox`) in the hub. Everything runs on the hub's Supabase project; there is no third-party chat service and no AI.

Status (20 Nov 2026): **live.** The backend is deployed, the Inbox is on my.fettle.ie, and since 20 Nov the widget is on every page of fettle.ie (WordPress Code Snippet #64) except the two booking pages. The hidden test page https://fettle.ie/chat-test/ still exists.

## How it fits together

| Piece | Where | Notes |
|---|---|---|
| Widget | WordPress Code Snippet #64 (source: `chat/snippet64.php` in the website folder) | Shadow DOM, no login. Keeps the conversation id and secret in the visitor's `localStorage` (`fettleChat.v1`). |
| `chat-visitor` edge function | `supabase/functions/chat-visitor` | The only thing the widget talks to. Public; see "Protections". |
| Tables | migration `20261119120000_live_chat.sql` | `chat_conversations`, `chat_messages`, `chat_conversation_secrets`. |
| Inbox | `src/components/admin/inbox`, `src/hooks/useChatInbox.ts`, `src/lib/chat.ts` | Reads and writes the tables directly; RLS limits it to admins. |

**Visitor → staff:** the widget posts to `chat-visitor`, which inserts the message with the service role. The Inbox gets it through Realtime `postgres_changes` (admins only, via RLS), with a 20–30 second refetch as a fallback.

**Staff → visitor:** the Inbox inserts the reply into `chat_messages`, then sends a `message` broadcast on the conversation's own Realtime channel (`chat_conversations.realtime_topic`, a random name). The widget hears it and fetches the conversation from `chat-visitor`. The broadcast carries no message text. If the socket is blocked, the widget polls instead (every 5 seconds while open).

**Typing indicators** are `typing` broadcasts on the same channel, both ways.

Database triggers keep each conversation's summary current (last message, unread count), reopen a closed chat when the visitor writes again, assign an unassigned chat to the first admin who replies, and force messages sent from a staff session to be `admin` messages from that person.

## Working hours

The widget has a working-hours table in Irish time (`HOURS` at the top of `chat-widget.html`; Monday to Friday, 9:00 to 17:00, as confirmed by Fettle on 20 Nov 2026).

- **In hours:** the visitor fills in the pre-chat form (below), then chats. Because they have already left a phone number or email, the old "Get replies by email too" card no longer appears.
- **Out of hours:** the widget shows a form instead: first name, last name, phone number, optional email and a message. The conversation is saved with `started_offline = true` and a system note, "we will respond to you as soon as we can". The Inbox marks it "Out of hours" and shows the phone number.

The hours live in the widget, not the database, so changing them means redeploying the widget.

## Pre-chat form (2 Dec 2026)

In working hours a visitor without a chat first sees a short form before they can type: **"I'm new to Fettle" / "I'm an existing client"**, their name, and a phone number or email (one box; an `@` makes it an email). Above it is a notice that this is not a therapy chat and is for booking and service questions only; the footer line says the same. The out-of-hours form asks the same new/existing question.

The widget sends the choice as `visitor_type` (`new_client` / `existing_client`) with the first message. It is stored on `chat_conversations.visitor_type` (null for chats before 2 Dec 2026), shown as a badge in the Inbox list and visitor panel, filterable with **All visitors / New clients / Existing clients**, and added to the alert email subject ("(existing client)"). The visitor picks it themselves, so it isn't verified.

**Checking the answer.** The visitor's pick isn't trusted on its own:

- When a chat starts, `chat-visitor` checks whether the typed email belongs to a my.fettle.ie account (`profiles.email`) and saves it as `chat_conversations.visitor_has_account`. A chat with an account is filed under **Existing clients** whatever the visitor picked.
- The Inbox counts earlier chats with the same email or phone (from the conversations it already loads; no column).
- When someone says "new" but has an account or has chatted before, the badge turns amber, e.g. "Said new · chatted before (1)", and the alert email subject says "(says new client, has an account)" or "(says new client, chatted before)". Earlier chats alone don't move a chat to Existing clients: chatting before doesn't make someone a client.
- Bookings in Acuity aren't checked (decided 2 Dec 2026: chats and accounts only).

The quick replies under the welcome differ by type. "Change my details" on the welcome card reopens the form.

## Returning visitors

A visitor's conversation stays in their browser. When they come back, days or weeks later, they see the whole history, and sending a message reopens the conversation in the Inbox with everything above it.

That only works in the same browser: visitors aren't logged in, so a different device starts a new conversation. To connect them, the Inbox's visitor panel lists other conversations where the same email or phone number was typed. The list is labelled "Same email/phone typed — not verified", because anyone can type someone else's details: staff must not treat it as proof of who they are talking to.

## Read and unread

Opening a conversation in the Inbox marks it read for the whole team; the read state is shared, not per person. To undo an accidental open:
- **Mark as unread** in the conversation's header puts back the visitor's messages since the team last replied (at least 1). It also closes the conversation, because leaving it open would mark it read again.
- Each row in the list has a small envelope button, shown on hover (always on touch screens). It marks that conversation read or unread without opening it.

If someone else has the same conversation open in their Inbox, it is marked read again for them straight away.

## Saved replies (9 Dec 2026)

The **Saved replies** button beside the reply box lists ready-made answers for the most common questions, grouped and searchable. Picking one fills the reply box with the visitor's first name (and the staff member's, once they have replied in that chat); nothing is sent until staff press Send, so it can be edited first. Text in [square brackets] is for staff to replace.

The replies live in `src/lib/chatMacros.ts`, written from the team's own chat replies. Changing one is a code change. The picker is `src/components/admin/inbox/MacroPicker.tsx`.

## Suggested replies (built 9 Dec 2026, switched off)

A **Suggest** button that drafts a reply with Claude. It is off and invisible until the team switches it on. See [CHAT_AI.md](CHAT_AI.md).

## Alerts for staff

- **Email:** every visitor message emails `CHAT_ALERT_EMAILS` with the message and a button that opens that chat in the Inbox (`/admin/inbox?c=<id>`). A message sent within 2 minutes of the previous one in the same chat doesn't send another email, so a visitor writing three lines in a row is one email. At most 30 alert emails go out in any hour across all chats (`ALERT_EMAILS_PER_HOUR`), because they share the Resend account with booking emails; past that, alerts appear under the bell only, and the 30th email says so. The email has no reply-to and marks the visitor's contact details as unverified: reply in the Inbox.
- **Desktop notifications:** switched on per browser from the top of the Inbox list ("Turn on desktop notifications", with a "Send a test" link afterwards). They appear for visitor messages while the hub is open in a tab, on any admin page, including when the tab is in the background. Clicking one opens that chat. They can't appear when no hub tab is open; that would need web push.
- **In the hub:** a sound, the unread badge on Inbox in the sidebar, the admin bell, and a toast on other admin pages.

## Reply emails to visitors

When staff reply and the visitor doesn't see it, for example because they closed the tab, the visitor gets an email.

- **Who:** only visitors who left an email address, either in the "Get replies by email too" card or the out-of-hours form.
- **When:** the reply has gone unseen for 5 minutes. A reply counts as seen once the visitor has the chat open on screen.
  - The job runs every 5 minutes (the `chat-reply-emails` pg_cron job in the database; `.github/workflows/chat-reply-emails.yml` runs it by hand), so the email arrives 5–15 minutes after the reply.
  - Replies more than 3 days old are never emailed.
- **What:** "{Name} from Fettle replied to your message", quoting up to the 3 newest unseen replies and a "Continue the chat" button.
  - The button goes to `https://fettle.ie/?fettle-chat=open`, which opens the chat. The history appears in the browser the visitor chatted from.
  - The email quotes only what staff wrote, never the visitor's own messages, because the address was typed by the visitor and isn't verified.
  - Replying to the email goes to hello@fettle.ie (`CHAT_VISITOR_REPLY_TO`).
- **How often:** one email per batch of unseen replies. If the visitor hasn't come back after an email, further replies wait 12 hours before another.
  - At most 60 of these emails go out in any hour.
  - `CHAT_VISITOR_EMAILS=off` turns them off.
- **In the Inbox:** staff see "If they don't see your reply within 5 minutes, it's emailed to …" under the reply box. "Reply emailed" with the time is in the visitor panel.

Code: `supabase/functions/chat-reply-emails`, migration `20261130120000_chat_reply_emails.sql` (adds `chat_conversations.visitor_notified_at`).

## Protections

- Only `https://fettle.ie` and `https://www.fettle.ie` may call `chat-visitor` (plus `CHAT_EXTRA_ORIGINS`).
- A conversation can only be read or written with the secret created for it. The database stores a SHA-256 of the secret in `chat_conversation_secrets`, which only the service role can read.
- The visitor's IP is never stored. An HMAC of it (keyed with `CHAT_IP_HASH_SECRET`, or the service-role key when that isn't set) is kept for the new-chat limit and blanked after a day.
- Limits: 2,000 characters a message, 120 requests a minute per IP, 5 new chats an hour per IP, 15 messages a minute per chat.
- Function logs hold error codes and counts only, never names or message text.
- `anon` has no access to any chat table.

## Deploying

Live's migration history has been tracked since 5 Nov 2026, so `supabase db push` works. Add schema changes as **new** migration files; don't edit one that has been applied.

1. **Database:** paste `supabase/migrations/20261119120000_live_chat.sql` into the Supabase SQL editor and run it. It is safe to re-run.
2. **Realtime:** in Supabase → Database → Publications, check `supabase_realtime` now lists `chat_messages` and `chat_conversations` (the migration adds them).
3. **Function:** `supabase functions deploy chat-visitor --project-ref gxeoillrmjezpehmcvrh`
4. **Secrets (optional):**
   - `CHAT_ALERT_EMAILS`: comma-separated addresses emailed about visitor messages. When it is unset the email goes to alex@fettle.ie; set it to `off` to send none. Every alert also goes under the admin bell.
   - `CHAT_EXTRA_ORIGINS`: extra allowed origins, e.g. a staging site.
5. **Frontend:** merge the branch; Vercel deploys it. Until step 1 is done the Inbox shows "Not set up yet".

## Testing

1. Open https://fettle.ie/chat-test/ and send a message.
2. Sign in to the hub as an admin, open **Inbox**, and reply.
3. Check both directions arrive without refreshing, the typing dots show, and the sidebar badge counts unread chats.

`?chatmock=1` on the test page runs the widget against a fake backend, for checking the design without sending anything.

## Not built yet

- Only admins can use the Inbox; there is no separate support role.
- No file attachments or business-hours message.
- No automatic deletion of old conversations. Decide a retention period before going site-wide.
- Emailing the visitor a reply they missed (their email is collected, but replies are only shown in the widget).
