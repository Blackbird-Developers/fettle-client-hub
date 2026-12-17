// admin-hub-emails — staff only. POST { action: "import" } brings Resend's
// last 30 days of sent hub emails into hub_email_sends (see logic.ts), so
// Admin > Email > Hub emails has figures from before sends were recorded.
// POST { action: "switches" } says which emails' on/off settings are on
// (switches.ts), as true or false only, so the page shows each email's real
// state.
//
// Safe to run again: emails already recorded are left as they are. It works
// through Resend's list for up to TIME_BUDGET_MS; if there's more, the answer
// carries `next`, and calling again with { action: "import", after: next }
// carries on from there.
//
// PRIVACY: recipients and subjects are read from Resend only to hash and to
// classify; neither is stored or logged. Logs carry counts only.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getCaller, unauthorized } from "../_shared/auth.ts";
import { emptyTally, IMPORT_DAYS, type ResendListedEmail, rowsFromPage } from "./logic.ts";
import { readEmailSwitches } from "./switches.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PAGE_SIZE = 100;
/** Resend allows a few requests a second; stay under it. */
const PAGE_GAP_MS = 550;
const TIME_BUDGET_MS = 90_000;
const MAX_PAGES = 300;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class ResendError extends Error {
  constructor(readonly status: number) {
    super(`Resend answered ${status}`);
  }
}

async function listPage(apiKey: string, after: string | null): Promise<{ data: ResendListedEmail[]; hasMore: boolean }> {
  const url = `https://api.resend.com/emails?limit=${PAGE_SIZE}${after ? `&after=${encodeURIComponent(after)}` : ""}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    if (response.status === 429) {
      await response.body?.cancel();
      await sleep(1200 * (attempt + 1));
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ResendError(response.status);
    }
    const body = await response.json();
    return { data: Array.isArray(body?.data) ? body.data : [], hasMore: body?.has_more === true };
  }
  throw new ResendError(429);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized(corsHeaders);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const asCaller = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get("Authorization")! } },
    });
    const { data: isAdmin, error: roleError } = await asCaller.rpc("has_role", { check_role: "admin" });
    if (roleError || !isAdmin) return json({ error: "Forbidden: Admin access required" }, 403);

    const body = await req.json().catch(() => null);
    if (body?.action === "switches") {
      // Which emails' on/off settings are on: true or false only, never a value.
      return json({ switches: readEmailSwitches((name) => Deno.env.get(name)) });
    }
    if (body?.action !== "import") return json({ error: "Unknown action" }, 400);
    const after = typeof body.after === "string" && /^[A-Za-z0-9-]{1,100}$/.test(body.after) ? body.after : null;

    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (!apiKey) return json({ error: "Resend isn't set up for this function." }, 500);

    const admin = createClient(supabaseUrl, serviceKey);
    const cutoffMs = Date.now() - IMPORT_DAYS * 86_400_000;
    const started = Date.now();
    const tally = emptyTally();
    let recorded = 0;
    let pages = 0;
    let cursor = after;
    let next: string | null = null;

    while (true) {
      const page = await listPage(apiKey, cursor);
      pages++;
      const { rows, pastCutoff } = await rowsFromPage(page.data, cutoffMs, tally);
      if (rows.length > 0) {
        const { data, error } = await admin
          .from("hub_email_sends")
          .upsert(rows, { onConflict: "resend_id", ignoreDuplicates: true })
          .select("id");
        if (error) throw new Error(`save failed ${error.code ?? ""}`);
        recorded += data?.length ?? 0;
      }
      const last = page.data[page.data.length - 1];
      if (pastCutoff || !page.hasMore || !last) break;
      cursor = last.id;
      if (Date.now() - started > TIME_BUDGET_MS || pages >= MAX_PAGES) {
        next = cursor;
        break;
      }
      await sleep(PAGE_GAP_MS);
    }

    console.log("admin-hub-emails import", { pages, ...tally, recorded, more: next !== null });
    return json({ ...tally, recorded, alreadyRecorded: tally.rows - recorded, next });
  } catch (error) {
    if (error instanceof ResendError) {
      console.error("admin-hub-emails: Resend list failed", error.status);
      return json({ error: `Resend didn't answer as expected (${error.status}). Please try again later.` }, 502);
    }
    console.error("admin-hub-emails failed:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
});
