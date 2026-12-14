// admin-therapist-access — Admin > Therapist access.
//
// Who may call it: admins only (user JWT with the admin role).
//
//   GET     linked therapist accounts, plus the Acuity calendars to choose from
//   POST    { email, calendarId, calendarName?, sendSetupEmail? }
//           links an account to a calendar. Creates the account if there is
//           none (no password; the therapist sets one from the emailed link).
//   DELETE  { userId }  removes the link. The account itself stays.
//
// Every change is written to admin_activity. Logs never hold emails.
//
// DEPLOY: imports ../_shared and ../admin-customer-insights, so deploy with the
// Supabase CLI, which bundles them.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { getCaller, unauthorized } from "../_shared/auth.ts";
import { isCareTeamCalendar } from "../admin-customer-insights/logic.ts";
import { buildSetupEmail, namesFromCalendar, parseLinkInput, parseUnlinkInput } from "./logic.ts";
import { sendHubEmail } from "../_shared/hubEmail.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
const RESET_REDIRECT = "https://my.fettle.ie/reset-password";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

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
    if (roleError || !isAdmin) {
      return json({ error: "Forbidden: Admin access required" }, 403);
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const logActivity = async (action: string, details: Record<string, unknown>) => {
      const { error } = await admin.from("admin_activity").insert({
        actor_id: caller.userId,
        actor_email: caller.email,
        action,
        details,
      });
      if (error) console.warn("admin-therapist-access: activity log failed", error.code ?? "");
    };

    switch (req.method) {
      case "GET": {
        const { data: links, error: linksError } = await admin
          .from("therapist_accounts")
          .select("user_id, calendar_id, calendar_name, created_at")
          .order("created_at", { ascending: true });
        if (linksError) throw new Error(`links read failed ${linksError.code ?? ""}`);

        const userIds = (links ?? []).map((link) => link.user_id);
        const { data: profiles, error: profilesError } = userIds.length
          ? await admin.from("profiles").select("user_id, email, first_name, last_name").in("user_id", userIds)
          : { data: [], error: null };
        if (profilesError) throw new Error(`profiles read failed ${profilesError.code ?? ""}`);
        const profileByUser = new Map((profiles ?? []).map((p) => [p.user_id, p]));

        // The calendars to choose from, with the email Acuity holds for each,
        // so the form can suggest it. Care team calendars are left out.
        let calendars: { id: number; name: string; email: string | null }[] = [];
        let calendarsError: string | null = null;
        const acuityUserId = Deno.env.get("ACUITY_USER_ID");
        const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
        if (acuityUserId && acuityApiKey) {
          const response = await fetch(`${ACUITY_API_BASE}/calendars`, {
            headers: { Authorization: `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}` },
          });
          if (response.ok) {
            const raw = (await response.json()) as { id: number; name?: string; email?: string }[];
            calendars = raw
              .filter((cal) => !isCareTeamCalendar(cal.id))
              .map((cal) => ({ id: cal.id, name: (cal.name ?? "").trim() || `Calendar ${cal.id}`, email: cal.email?.trim() || null }))
              .sort((a, b) => a.name.localeCompare(b.name));
          } else {
            await response.body?.cancel();
            calendarsError = `Acuity calendars unavailable (${response.status})`;
          }
        } else {
          calendarsError = "Acuity credentials not configured";
        }

        return json({
          therapists: (links ?? []).map((link) => {
            const profile = profileByUser.get(link.user_id);
            return {
              userId: link.user_id,
              calendarId: Number(link.calendar_id),
              calendarName: link.calendar_name,
              linkedAt: link.created_at,
              email: profile?.email ?? null,
              name: [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || null,
            };
          }),
          calendars,
          calendarsError,
        });
      }

      case "POST": {
        const body = await req.json().catch(() => null);
        const parsed = parseLinkInput(body);
        if (!parsed.ok) return json({ error: parsed.error }, 400);
        const { email, calendarId, calendarName } = parsed.value;
        if (isCareTeamCalendar(calendarId)) {
          return json({ error: "Care team calendars can't be linked to the therapist area." }, 400);
        }

        const { data: calendarTaken } = await admin
          .from("therapist_accounts")
          .select("user_id")
          .eq("calendar_id", calendarId)
          .maybeSingle();
        if (calendarTaken) {
          return json({ error: "That calendar is already linked to an account. Remove that link first." }, 409);
        }

        // The account: an existing one with this email, or a new one with no
        // password. The sign-up trigger creates its profile.
        let userId: string | null = null;
        let created = false;
        const { data: profile } = await admin
          .from("profiles")
          .select("user_id")
          .eq("email", email)
          .maybeSingle();
        if (profile?.user_id) {
          userId = profile.user_id;
        } else {
          const names = namesFromCalendar(calendarName);
          const { data: newUser, error: createError } = await admin.auth.admin.createUser({
            email,
            email_confirm: true,
            user_metadata: names ?? {},
          });
          if (createError || !newUser.user) {
            console.error("admin-therapist-access: create account failed", createError?.status ?? "");
            return json(
              { error: "Couldn't create an account for that email. If they already have one, ask them to sign in once and try again." },
              409,
            );
          }
          userId = newUser.user.id;
          created = true;
        }

        const { error: insertError } = await admin.from("therapist_accounts").insert({
          user_id: userId,
          calendar_id: calendarId,
          calendar_name: calendarName,
          created_by: caller.userId,
        });
        if (insertError) {
          if (insertError.code === "23505") {
            return json({ error: "That account is already linked to a calendar. Remove that link first." }, 409);
          }
          throw new Error(`link insert failed ${insertError.code ?? ""}`);
        }

        // The set-up email: always for a new account, on request otherwise.
        let emailSent = false;
        const wantsEmail = created || (body as Record<string, unknown>)?.sendSetupEmail === true;
        const resendApiKey = Deno.env.get("RESEND_API_KEY");
        if (wantsEmail && resendApiKey) {
          const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
            type: "recovery",
            email,
            options: { redirectTo: RESET_REDIRECT },
          });
          const actionLink = linkData?.properties?.action_link;
          if (!linkError && actionLink) {
            const message = buildSetupEmail({ firstName: namesFromCalendar(calendarName)?.first_name ?? null, link: actionLink });
            const sent = await sendHubEmail(resendApiKey, "therapist_setup", {
              from: "Fettle <noreply@notifications.fettle.ie>",
              to: [email],
              subject: message.subject,
              html: message.html,
            });
            emailSent = sent.ok;
            if (!sent.ok) console.error("admin-therapist-access: set-up email failed", sent.status);
          } else {
            console.error("admin-therapist-access: set-up link failed", linkError?.status ?? "");
          }
        }

        await logActivity("therapist.linked", { email, calendarId, calendarName, created, emailSent });
        return json({ linked: true, userId, created, emailSent });
      }

      case "DELETE": {
        const parsed = parseUnlinkInput(await req.json().catch(() => null));
        if (!parsed.ok) return json({ error: parsed.error }, 400);
        const { data: removed, error: deleteError } = await admin
          .from("therapist_accounts")
          .delete()
          .eq("user_id", parsed.userId)
          .select("calendar_id, calendar_name")
          .maybeSingle();
        if (deleteError) throw new Error(`unlink failed ${deleteError.code ?? ""}`);
        if (!removed) return json({ error: "That account isn't linked." }, 404);
        await logActivity("therapist.unlinked", {
          userId: parsed.userId,
          calendarId: Number(removed.calendar_id),
          calendarName: removed.calendar_name,
        });
        return json({ unlinked: true });
      }

      default:
        return json({ error: "Method not allowed" }, 405);
    }
  } catch (error) {
    console.error("admin-therapist-access error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
