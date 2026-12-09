// chat-suggest-reply: drafts a reply for the Inbox with Claude.
//
// SWITCHED OFF unless the secret CHAT_AI_LIVE is exactly "true" AND
// ANTHROPIC_API_KEY is saved. While off it answers { enabled: false }, sends
// nothing anywhere, and the Inbox shows no button. See docs/CHAT_AI.md.
//
//   POST { "status": true }                    -> { enabled }
//   POST { conversationId, savedReplies }      -> { enabled, suggestion }
//
// Admin only: the caller's JWT and admin role are checked, and the chat is
// read with the caller's own access (the same rules as the Inbox page).
//
// The draft is only ever returned to the page, which puts it in the reply
// box. Nothing here sends a chat message.
//
// PRIVACY: what leaves the hub is the text of the latest messages in this
// chat, the visitor's first name, and a sample of the team's recent replies.
// Email addresses and phone numbers are masked first. The visitor's email,
// phone, surname and page details are never sent. Logs are counts only.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import {
  MAX_STYLE_EXAMPLES,
  MAX_TRANSCRIPT_MESSAGES,
  MODEL,
  type TranscriptMessage,
  buildSystemPrompt,
  buildTranscript,
  buildUserMessage,
  cleanFirstName,
  cleanSavedReplies,
  cleanSuggestion,
  needsReply,
  pickStyleExamples,
  readConfig,
} from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization header" }, 401);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);

    const { data: isAdmin, error: roleError } = await supabase.rpc("has_role", { check_role: "admin" });
    if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);

    const config = readConfig((name) => Deno.env.get(name));
    const body = await req.json().catch(() => ({}));
    if (!config.live || body?.status === true) return json({ enabled: config.live });

    const conversationId = typeof body?.conversationId === "string" ? body.conversationId : "";
    if (!UUID.test(conversationId)) return json({ error: "Which chat?" }, 400);

    const [conversation, latest, teamReplies, profile] = await Promise.all([
      supabase.from("chat_conversations").select("visitor_name").eq("id", conversationId).maybeSingle(),
      supabase
        .from("chat_messages")
        .select("sender, body")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(MAX_TRANSCRIPT_MESSAGES),
      supabase
        .from("chat_messages")
        .select("body")
        .eq("sender", "admin")
        .neq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(MAX_STYLE_EXAMPLES * 3),
      supabase.from("profiles").select("first_name").eq("user_id", user.id).maybeSingle(),
    ]);
    if (conversation.error || latest.error) return json({ error: "Couldn't read this chat." }, 500);
    if (!conversation.data) return json({ error: "That chat wasn't found." }, 404);

    const messages = ((latest.data ?? []) as TranscriptMessage[]).slice().reverse();
    if (!needsReply(messages)) {
      return json({ enabled: true, suggestion: null, reason: "nothing_to_answer" });
    }

    const firstName = cleanFirstName((conversation.data.visitor_name ?? "").trim().split(/\s+/)[0]);
    const staffName = cleanFirstName(profile.data?.first_name);
    const system = buildSystemPrompt(
      cleanSavedReplies(body?.savedReplies),
      pickStyleExamples(((teamReplies.data ?? []) as { body: string }[]).map((row) => row.body))
    );

    const client = new Anthropic({ apiKey: config.apiKey! });
    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        // A chat reply is short and someone is waiting for it.
        output_config: { effort: "low" },
        // If the model declines, the API retries on another model in the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: buildUserMessage(buildTranscript(messages), { firstName, staffName }) }],
      });
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) {
        console.error("chat-suggest-reply: the Anthropic key was rejected");
        return json({ error: "The Claude key isn't working. Please tell an admin." }, 502);
      }
      if (error instanceof Anthropic.RateLimitError) {
        return json({ error: "Claude is busy. Try again in a minute." }, 429);
      }
      if (error instanceof Anthropic.APIError) {
        console.error(`chat-suggest-reply: Claude returned ${error.status}`);
        return json({ error: "Couldn't get a suggestion just now." }, 502);
      }
      throw error;
    }

    if (response.stop_reason === "refusal") {
      console.log("chat-suggest-reply: declined");
      return json({ enabled: true, suggestion: null, reason: "declined" });
    }

    let text = "";
    for (const block of response.content) {
      if (block.type === "text") text += block.text;
    }
    const suggestion = cleanSuggestion(text);
    console.log(
      `chat-suggest-reply: ok, ${messages.length} messages in, ${suggestion.length} characters out, ` +
        `${response.usage.input_tokens} + ${response.usage.cache_read_input_tokens ?? 0} cached in, ${response.usage.output_tokens} out`
    );
    return json({ enabled: true, suggestion: suggestion || null, reason: suggestion ? undefined : "empty" });
  } catch (error) {
    console.error("chat-suggest-reply failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Couldn't get a suggestion just now." }, 500);
  }
});
