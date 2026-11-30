-- Emailing website visitors a reply from the team that they haven't seen
-- (docs/LIVE_CHAT.md, "Reply emails to visitors").
--
-- The chat-reply-emails function stamps visitor_notified_at when it emails
-- the visitor, so each batch of unseen replies is emailed once. It also
-- counts these stamps for its hourly cap. Only the service role writes the
-- column; staff can read it, and the Inbox shows it. Safe to re-run.
ALTER TABLE public.chat_conversations
  ADD COLUMN IF NOT EXISTS visitor_notified_at TIMESTAMP WITH TIME ZONE;

-- The job looks for conversations whose last message is from staff and
-- whose visitor left an email address.
CREATE INDEX IF NOT EXISTS chat_conversations_reply_email_idx
  ON public.chat_conversations (last_message_at)
  WHERE last_message_sender = 'admin' AND visitor_email IS NOT NULL;

-- For the hourly cap.
CREATE INDEX IF NOT EXISTS chat_conversations_visitor_notified_idx
  ON public.chat_conversations (visitor_notified_at)
  WHERE visitor_notified_at IS NOT NULL;

-- Make the API see the new column straight away.
NOTIFY pgrst, 'reload schema';
