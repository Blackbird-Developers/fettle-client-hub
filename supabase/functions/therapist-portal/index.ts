// therapist-portal — data for the therapist area (/therapist).
//
// Who may call it: a signed-in user whose account an admin has linked to an
// Acuity calendar (public.therapist_accounts). Every answer is about that one
// calendar only: Acuity is asked for that calendar's bookings, and
// logic.ts drops anything from another calendar as a second check.
//
// Actions (GET):
//   ?action=me                          the linked calendar
//   ?action=schedule&from=&to=          bookings between two dates (YYYY-MM-DD)
//   ?action=client&appointment=<id>     sessions with that booking's client
//   ?action=comments&appointment=<id>   notes for the care team about that client
//
// Actions (POST, JSON body; see parsePortalRequest in attendance.ts):
//   attendance       mark a booking attended, no-show or late cancellation;
//                    saved here and, where safe, as the Acuity label
//   comment          send the care team a note about the booking's client
//   delete-comment   delete one of this account's own notes
// Each POST first reads the booking from Acuity and refuses it unless it is
// on the caller's calendar. No-shows, late cancellations and notes are posted
// to admin_notifications for the care team.
//
// PRIVACY: answers hold client names and booking form answers, never client
// email addresses or phone numbers (see logic.ts). Requests name bookings,
// not clients. Logs stay counts-only: never log names, emails, phones, form
// answers or booking ids.
//
// DEPLOY: imports ../admin-customer-insights/logic.ts and ../_shared, so
// deploy with the Supabase CLI, which bundles them.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { requireSupportedAppVersion } from "../_shared/appVersion.ts";
import { forbidden, getCaller, unauthorized } from "../_shared/auth.ts";
import { customerKey } from "../admin-customer-insights/logic.ts";
import {
  type MirrorSessionRow,
  type PortalAcuityAppointment,
  buildClientHistory,
  buildSchedule,
  clientName,
  parseAppointmentId,
  parseRange,
} from "./logic.ts";
import {
  type AcuitySync,
  type AttendanceRow,
  type CommentRow,
  type StaffNotice,
  COMMENTS_PER_DAY,
  attendanceBlocked,
  attendanceDedupeKey,
  attendanceNotice,
  commentDedupeKey,
  commentNotice,
  labelApplied,
  parsePortalRequest,
  planLabelChange,
  sessionAttendance,
  toComments,
} from "./attendance.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-app-version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const ACUITY_API_BASE = "https://acuityscheduling.com/api/v1";
/** Bookings per Acuity request; a therapist has far fewer in 62 days. */
const ACUITY_MAX = 500;
const MIRROR_PAGE = 1000;
// No email or phone: therapists never get them (see logic.ts).
const MIRROR_COLUMNS = "id, customer_key, datetime, canceled, kind, type, first_name, last_name";
/** Booking ids per `in (...)` filter, to keep request URLs short. */
const ID_CHUNK = 200;
const ATTENDANCE_COLUMNS = "appointment_id, status, marked_at, acuity_sync, acuity_kept_label";
const COMMENT_COLUMNS = "id, appointment_id, session_start, author_id, body, created_at";
const COMMENTS_SHOWN = 50;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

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

  // An old build of the MyFettle app is told to update (426) instead of
  // breaking if these answers ever change shape. The website sends no
  // x-app-version header, so it is never blocked.
  const tooOld = requireSupportedAppVersion(req, corsHeaders);
  if (tooOld) return tooOld;

  if (req.method !== "GET" && req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const caller = await getCaller(req);
    if (!caller) return unauthorized(corsHeaders);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey);

    const { data: link, error: linkError } = await admin
      .from("therapist_accounts")
      .select("calendar_id, calendar_name")
      .eq("user_id", caller.userId)
      .maybeSingle();
    if (linkError) {
      console.error("therapist-portal: link lookup failed", linkError.code ?? "");
      return json({ error: "Could not check your therapist access." }, 500);
    }
    if (!link) {
      return forbidden(corsHeaders, "This account isn't set up for the therapist area.");
    }
    const calendarId = Number(link.calendar_id);
    const calendarName: string | null = link.calendar_name ?? null;

    const acuityUserId = Deno.env.get("ACUITY_USER_ID");
    const acuityApiKey = Deno.env.get("ACUITY_API_KEY");
    if (!acuityUserId || !acuityApiKey) {
      return json({ error: "Acuity credentials not configured" }, 500);
    }
    const acuityAuth = `Basic ${btoa(`${acuityUserId}:${acuityApiKey}`)}`;

    // Calls Acuity, retrying rate limits and server errors. Errors carry only the status.
    async function acuity(path: string, init: RequestInit = {}): Promise<Response> {
      for (let attempt = 0; ; attempt++) {
        const response = await fetch(`${ACUITY_API_BASE}${path}`, {
          ...init,
          headers: { Authorization: acuityAuth, "Content-Type": "application/json" },
        });
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt >= 2) return response;
        await response.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }

    // One booking, only if it is on this therapist's calendar.
    async function ownBooking(appointmentId: number): Promise<PortalAcuityAppointment | null> {
      const response = await acuity(`/appointments/${appointmentId}`);
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Acuity API error: ${response.status}`);
      }
      const appt = (await response.json()) as PortalAcuityAppointment;
      return Number(appt.calendarID) === calendarId ? appt : null;
    }

    async function postNotice(notice: StaffNotice | null) {
      if (!notice) return;
      const { error } = await admin.from("admin_notifications").upsert(notice, { onConflict: "dedupe_key", ignoreDuplicates: true });
      if (error) console.error("therapist-portal: notice failed", error.code ?? "");
    }

    if (req.method === "POST") {
      const parsed = parsePortalRequest(await req.json().catch(() => null));
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const request = parsed.request;
      const therapist = calendarName ?? "Your therapist";

      if (request.action === "delete-comment") {
        const { data: deleted, error } = await admin
          .from("session_comments")
          .delete()
          .eq("id", request.commentId)
          .eq("calendar_id", calendarId)
          .eq("author_id", caller.userId)
          .select("id");
        if (error) throw new Error(`comment delete failed ${error.code ?? ""}`);
        if (!deleted || deleted.length === 0) return json({ error: "We couldn't find that note." }, 404);
        // The care team's copy goes too.
        const { error: noticeError } = await admin
          .from("admin_notifications")
          .delete()
          .eq("dedupe_key", commentDedupeKey(request.commentId));
        if (noticeError) console.error("therapist-portal: notice delete failed", noticeError.code ?? "");
        console.log("therapist-portal comment deleted");
        return json({ ok: true });
      }

      const appt = await ownBooking(request.appointmentId);
      if (!appt) return json({ error: "We couldn't find this booking in your calendar." }, 404);
      const context = {
        appointmentId: appt.id,
        calendarId,
        therapist,
        clientName: clientName(appt.firstName, appt.lastName),
        clientEmail: (appt.email ?? "").trim() || null,
        sessionStart: appt.datetime,
      };

      if (request.action === "attendance") {
        const blocked = attendanceBlocked(request.status, {
          startMs: Date.parse(appt.datetime),
          nowMs: Date.now(),
          canceled: Boolean(appt.canceled),
        });
        if (blocked) return json({ error: blocked }, 400);

        const { data: previous } = await admin
          .from("session_attendance")
          .select("status")
          .eq("appointment_id", appt.id)
          .maybeSingle();

        // Acuity label: one per booking, and the care team's other labels stay.
        const plan = planLabelChange(appt.labels, request.status);
        let acuitySync: AcuitySync = "synced";
        let keptLabel: string | null = null;
        if (plan.kind === "keep") {
          acuitySync = "kept_label";
          keptLabel = plan.label;
        } else if (plan.kind === "set") {
          const response = await acuity(`/appointments/${appt.id}?admin=true`, {
            method: "PUT",
            body: JSON.stringify({ labels: [{ id: plan.labelId }] }),
          });
          const reply = response.ok ? await response.json().catch(() => null) : null;
          if (!response.ok) await response.body?.cancel();
          acuitySync = labelApplied(reply, plan.labelId) ? "synced" : "failed";
          if (acuitySync === "failed") console.error("therapist-portal: Acuity label not applied", response.status);
        }

        const row = {
          appointment_id: appt.id,
          calendar_id: calendarId,
          status: request.status,
          marked_by: caller.userId,
          marked_at: new Date().toISOString(),
          acuity_sync: acuitySync,
          acuity_kept_label: keptLabel,
        };
        const { error: saveError } = await admin.from("session_attendance").upsert(row, { onConflict: "appointment_id" });
        if (saveError) throw new Error(`attendance save failed ${saveError.code ?? ""}`);

        // A no-show changed to attended: take back the care team's notice
        // if nobody has read it yet.
        const previousStatus = previous?.status;
        if (previousStatus && previousStatus !== request.status && previousStatus !== "attended") {
          const { error } = await admin
            .from("admin_notifications")
            .delete()
            .eq("dedupe_key", attendanceDedupeKey(appt.id, previousStatus))
            .is("read_at", null);
          if (error) console.error("therapist-portal: notice delete failed", error.code ?? "");
        }
        await postNotice(attendanceNotice({ ...context, status: request.status, acuitySync, keptLabel }));

        console.log("therapist-portal attendance", { status: request.status, acuitySync });
        return json({ attendance: sessionAttendance(row as AttendanceRow, appt.labels, appt.noShow) });
      }

      // request.action === "comment"
      const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
      const { count, error: countError } = await admin
        .from("session_comments")
        .select("id", { count: "exact", head: true })
        .eq("calendar_id", calendarId)
        .gte("created_at", since);
      if (countError) throw new Error(`comment count failed ${countError.code ?? ""}`);
      if ((count ?? 0) >= COMMENTS_PER_DAY) {
        return json({ error: "That's a lot of notes today. Please email the care team instead." }, 429);
      }
      const { data: saved, error: insertError } = await admin
        .from("session_comments")
        .insert({
          appointment_id: appt.id,
          session_start: appt.datetime,
          calendar_id: calendarId,
          customer_key: customerKey(appt),
          author_id: caller.userId,
          body: request.body,
        })
        .select(COMMENT_COLUMNS)
        .single();
      if (insertError || !saved) throw new Error(`comment save failed ${insertError?.code ?? ""}`);
      await postNotice(commentNotice({ ...context, commentId: saved.id, body: request.body }));
      console.log("therapist-portal comment saved");
      return json({ comment: toComments([saved as CommentRow], caller.userId)[0] });
    }

    const params = new URL(req.url).searchParams;
    const action = params.get("action");

    // Every mirror row for this calendar (optionally one client), paged so
    // nothing is cut off at the API's row limit.
    async function mirrorRows(filter: { keys?: string[]; key?: string }): Promise<MirrorSessionRow[]> {
      const rows: MirrorSessionRow[] = [];
      for (let from = 0; ; from += MIRROR_PAGE) {
        let query = admin
          .from("acuity_appointments")
          .select(MIRROR_COLUMNS)
          .eq("calendar_id", calendarId)
          .order("id", { ascending: true })
          .range(from, from + MIRROR_PAGE - 1);
        if (filter.key) query = query.eq("customer_key", filter.key);
        if (filter.keys) query = query.in("customer_key", filter.keys);
        const { data, error } = await query;
        if (error) throw new Error(`mirror read failed ${error.code ?? ""}`);
        rows.push(...((data ?? []) as MirrorSessionRow[]));
        if (!data || data.length < MIRROR_PAGE) return rows;
      }
    }

    // The client key of one of this calendar's bookings, from the mirror.
    // Null when the booking isn't on this calendar or isn't mirrored yet.
    async function mirrorClientKey(appointmentId: number): Promise<string | null> {
      const { data, error } = await admin
        .from("acuity_appointments")
        .select("customer_key")
        .eq("id", appointmentId)
        .eq("calendar_id", calendarId)
        .maybeSingle();
      if (error) throw new Error(`mirror read failed ${error.code ?? ""}`);
      return data?.customer_key ?? null;
    }

    // The client key of one of this calendar's bookings: the mirror first,
    // then Acuity for a booking made since the last mirror run. Stays on the
    // server: the key holds the client's email or phone.
    async function clientKeyFor(appointmentId: number): Promise<string | null> {
      const mirrored = await mirrorClientKey(appointmentId);
      if (mirrored) return mirrored;
      const appt = await ownBooking(appointmentId);
      return appt ? customerKey(appt) : null;
    }

    switch (action) {
      case "me":
        return json({ calendarId, calendarName });

      case "schedule": {
        const range = parseRange(params.get("from"), params.get("to"));
        if (!range.ok) return json({ error: range.error }, 400);
        const { from, to } = range;

        async function acuityAppointments(canceled: boolean): Promise<PortalAcuityAppointment[]> {
          const query = new URLSearchParams({
            calendarID: String(calendarId),
            minDate: from,
            maxDate: to,
            max: String(ACUITY_MAX),
          });
          if (canceled) query.set("canceled", "true");
          const response = await acuity(`/appointments?${query}`);
          if (response.ok) return await response.json();
          await response.body?.cancel();
          throw new Error(`Acuity API error: ${response.status}`);
        }

        const [active, cancelled] = await Promise.all([acuityAppointments(false), acuityAppointments(true)]);
        const live = [...active, ...cancelled];
        const keys = [...new Set(live.map((appt) => customerKey(appt)))];
        const history = keys.length > 0 ? await mirrorRows({ keys }) : [];
        const ids = [...new Set(live.filter((appt) => Number(appt.calendarID) === calendarId).map((appt) => appt.id))];
        const attendance: AttendanceRow[] = [];
        const commentAppointmentIds: number[] = [];
        for (const part of chunks(ids, ID_CHUNK)) {
          const [marked, notes] = await Promise.all([
            admin.from("session_attendance").select(ATTENDANCE_COLUMNS).eq("calendar_id", calendarId).in("appointment_id", part),
            admin.from("session_comments").select("appointment_id").eq("calendar_id", calendarId).in("appointment_id", part),
          ]);
          if (marked.error) throw new Error(`attendance read failed ${marked.error.code ?? ""}`);
          if (notes.error) throw new Error(`comment read failed ${notes.error.code ?? ""}`);
          attendance.push(...((marked.data ?? []) as AttendanceRow[]));
          commentAppointmentIds.push(...(notes.data ?? []).map((row) => Number(row.appointment_id)));
        }
        const schedule = buildSchedule({
          calendarId,
          calendarName,
          from,
          to,
          live,
          mirrorRows: history,
          attendance,
          commentAppointmentIds,
        });
        console.log("therapist-portal schedule", {
          sessions: schedule.sessions.length,
          historyRows: history.length,
          truncated: active.length >= ACUITY_MAX || cancelled.length >= ACUITY_MAX,
        });
        return json(schedule);
      }

      case "client": {
        // Asked for by booking: the client key holds their email or phone.
        const appointmentId = parseAppointmentId(params.get("appointment"));
        if (appointmentId === null) return json({ error: "Unknown session." }, 400);
        const key = await clientKeyFor(appointmentId);
        if (!key) return json({ error: "We couldn't find this booking in your calendar." }, 404);
        const rows = await mirrorRows({ key });
        const history = buildClientHistory(rows, key, Date.now());
        if (!history) return json({ error: "No sessions with this client." }, 404);
        console.log("therapist-portal client", { sessions: history.sessions.length });
        return json(history);
      }

      case "comments": {
        const appointmentId = parseAppointmentId(params.get("appointment"));
        if (appointmentId === null) return json({ error: "Unknown session." }, 400);
        const key = await clientKeyFor(appointmentId);
        if (!key) return json({ error: "We couldn't find this booking in your calendar." }, 404);
        const { data, error } = await admin
          .from("session_comments")
          .select(COMMENT_COLUMNS)
          .eq("calendar_id", calendarId)
          .eq("customer_key", key)
          .order("created_at", { ascending: false })
          .limit(COMMENTS_SHOWN);
        if (error) throw new Error(`comment read failed ${error.code ?? ""}`);
        return json({ comments: toComments((data ?? []) as CommentRow[], caller.userId) });
      }

      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (error) {
    console.error("therapist-portal error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Something went wrong loading your sessions. Please try again." }, 500);
  }
});
