-- Live chat: the widget now asks visitors, before the chat starts, whether
-- they are new to Fettle or an existing client (docs/LIVE_CHAT.md). The
-- Inbox splits conversations on it. NULL for chats started before 2 Dec 2026.
ALTER TABLE public.chat_conversations
  ADD COLUMN IF NOT EXISTS visitor_type TEXT
  CHECK (visitor_type IN ('new_client', 'existing_client'));
