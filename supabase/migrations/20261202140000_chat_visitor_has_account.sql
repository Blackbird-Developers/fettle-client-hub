-- Live chat: when a chat starts, chat-visitor checks whether the email the
-- visitor typed belongs to a my.fettle.ie account (profiles.email) and saves
-- the answer here. The Inbox files such chats under existing clients even if
-- the visitor picked "I'm new to Fettle" (docs/LIVE_CHAT.md).
ALTER TABLE public.chat_conversations
  ADD COLUMN IF NOT EXISTS visitor_has_account BOOLEAN NOT NULL DEFAULT false;
