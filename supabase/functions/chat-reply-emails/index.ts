// chat-reply-emails — emails website visitors a reply from the team that
// they haven't seen (docs/LIVE_CHAT.md, "Reply emails to visitors").
//
// Run every 5 minutes by the chat-reply-emails GitHub Actions workflow
// (x-cron-secret), or by our own functions (service-role key). For each
// conversation where staff spoke last, the visitor left an email and hasn't
// read the reply within UNSEEN_FOR_MS, it sends one email with the unseen
// replies (needsReplyEmail in logic.ts) and stamps
// chat_conversations.visitor_notified_at.
//
// The visitor's email address is unverified, so the email quotes only what
// staff wrote, never the visitor's own messages. Its reply-to is Fettle's
// support address (CHAT_VISITOR_REPLY_TO, default hello@fettle.ie). At most
// REPLY_EMAILS_PER_HOUR go out in any hour. CHAT_VISITOR_EMAILS=off turns
// the emails off. Logs carry counts and error codes only.
//
// DEPLOY: `supabase functions deploy chat-reply-emails` with the CLI (it
// imports ../chat-visitor/logic.ts). Needs the [functions.chat-reply-emails]
// verify_jwt = false entry in config.toml and migration
// 20261130120000_chat_reply_emails.sql.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { isMachineRequest } from "../_shared/auth.ts";
import {
  MAX_REPLIES_IN_EMAIL,
  MAX_REPLY_AGE_MS,
  REPLY_EMAILS_PER_HOUR,
  UNSEEN_FOR_MS,
  needsReplyEmail,
  replyEmail,
  unseenSince,
} from "./logic.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!isMachineRequest(req)) return json(401, { error: "unauthorized" });

  if ((Deno.env.get("CHAT_VISITOR_EMAILS") ?? "").trim().toLowerCase() === "off") {
    return json(200, { sent: 0, off: true });
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!supabaseUrl || !serviceKey || !apiKey) {
    console.error("chat-reply-emails: missing env");
    return json(500, { error: "not_configured" });
  }
  const website = (Deno.env.get("WEBSITE_URL") ?? "https://fettle.ie").replace(/\/+$/, "");
  const replyTo = (Deno.env.get("CHAT_VISITOR_REPLY_TO") ?? "").trim() || "hello@fettle.ie";
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const now = Date.now();

  try {
    // Hourly cap, counted from the stamps this job leaves.
    const { count: sentLastHour, error: countError } = await admin
      .from("chat_conversations")
      .select("id", { count: "exact", head: true })
      .gte("visitor_notified_at", new Date(now - 60 * 60 * 1000).toISOString());
    if (countError) throw new Error(countError.message);
    let budget = REPLY_EMAILS_PER_HOUR - (sentLastHour ?? 0);
    if (budget <= 0) {
      console.log("chat-reply-emails: hourly cap reached");
      return json(200, { sent: 0, capped: true });
    }

    const { data: candidates, error } = await admin
      .from("chat_conversations")
      .select("id, visitor_name, visitor_email, last_message_at, last_message_sender, visitor_last_read_at, visitor_notified_at")
      .eq("last_message_sender", "admin")
      .not("visitor_email", "is", null)
      .lte("last_message_at", new Date(now - UNSEEN_FOR_MS).toISOString())
      .gte("last_message_at", new Date(now - MAX_REPLY_AGE_MS).toISOString())
      .order("last_message_at", { ascending: true })
      .limit(200);
    if (error) throw new Error(error.message);

    let sent = 0;
    let failed = 0;
    for (const c of (candidates ?? []).filter((row) => needsReplyEmail(row, now))) {
      if (budget <= 0) break;

      const { data: replies, error: replyError } = await admin
        .from("chat_messages")
        .select("body, sender_name, created_at")
        .eq("conversation_id", c.id)
        .eq("sender", "admin")
        .gt("created_at", unseenSince(c))
        .order("created_at", { ascending: false })
        .limit(MAX_REPLIES_IN_EMAIL);
      if (replyError) {
        failed++;
        continue;
      }
      if (!replies?.length) continue;

      // Claim the conversation before sending, so two runs at once can't
      // both email it; the claim is undone if the email doesn't go.
      const stampedAt = new Date().toISOString();
      let claim = admin.from("chat_conversations").update({ visitor_notified_at: stampedAt }).eq("id", c.id);
      claim = c.visitor_notified_at ? claim.eq("visitor_notified_at", c.visitor_notified_at) : claim.is("visitor_notified_at", null);
      const { data: claimed, error: claimError } = await claim.select("id");
      if (claimError) {
        failed++;
        continue;
      }
      if (!claimed?.length) continue;

      const mail = replyEmail({
        visitorName: c.visitor_name,
        replies: [...replies].reverse(),
        chatUrl: `${website}/?fettle-chat=open`,
        replyTo,
      });
      let ok = false;
      try {
        const resp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: "Fettle <noreply@notifications.fettle.ie>",
            to: [c.visitor_email],
            reply_to: replyTo,
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
          }),
        });
        ok = resp.ok;
        if (!ok) console.error("chat-reply-emails: send failed:", resp.status);
      } catch {
        console.error("chat-reply-emails: send failed");
      }

      if (!ok) {
        failed++;
        await admin
          .from("chat_conversations")
          .update({ visitor_notified_at: c.visitor_notified_at })
          .eq("id", c.id)
          .eq("visitor_notified_at", stampedAt);
        continue;
      }
      sent++;
      budget--;
    }

    console.log(`chat-reply-emails: ${sent} sent, ${failed} failed`);
    return json(200, { sent, failed });
  } catch (err) {
    console.error("chat-reply-emails failed:", err instanceof Error ? err.message : "unknown");
    return json(500, { error: "internal_error" });
  }
});
