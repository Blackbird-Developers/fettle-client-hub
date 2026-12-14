// Sends one hub email through Resend and records it in hub_email_sends, for
// the figures on Admin > Email > Hub emails. Every edge function that emails
// a client, visitor, staff member or therapist goes through this.
//
// The record never gets in the way of the email: it's written after Resend
// has answered, it never throws, and if it fails only a short code is logged.
// resend-webhook then fills in delivered, opened, clicked, bounced and spam.
//
// PRIVACY: see hubEmailCore.ts. Logs carry status codes only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import type { HubEmailType } from "./emailTypes.ts";
import {
  type HubEmailMessage,
  type HubEmailResult,
  liveSendRow,
  postToResend,
} from "./hubEmailCore.ts";

export type { HubEmailMessage, HubEmailResult };

export async function sendHubEmail(
  apiKey: string,
  type: HubEmailType,
  message: HubEmailMessage,
): Promise<HubEmailResult> {
  const result = await postToResend(apiKey, type, message);
  await recordSend(type, message.to, result);
  return result;
}

async function recordSend(type: HubEmailType, to: string | string[], result: HubEmailResult): Promise<void> {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      console.warn("hub email not recorded: no service key", type);
      return;
    }
    const row = await liveSendRow(type, to, result, new Date().toISOString());
    const { error } = await createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
      .from("hub_email_sends")
      .insert(row);
    if (error) console.warn("hub email not recorded", type, error.code ?? "");
  } catch {
    console.warn("hub email not recorded", type);
  }
}
