// Push notifications to the MyFettle app through the Expo Push API.
//
// Sent next to the emails the existing functions already send; never instead
// of them. Every helper here is best-effort: it never throws, so a push
// problem can't fail a booking, a payment or the email.
//
// Tokens live in public.device_tokens (registered by the app through
// register_device_token). Tokens Expo reports as DeviceNotRegistered (app
// uninstalled, or notifications revoked) are deleted.
//
// Errors: Expo answers a send with one "ticket" per message, and later with a
// "receipt" once Apple or Google has taken it. Every ticket error is logged.
// Ticket ids are kept in public.push_tickets and checkPushReceipts() reads
// their receipts on a later run (session-reminders, every 15 minutes), so a
// missing or wrong Firebase key (InvalidCredentials, MismatchSenderId) shows
// in the logs instead of failing silently.
//
// Android: channelId "default" is the channel the app creates ("Session
// reminders"); without it Android files the message under a generic channel.
// priority "high" stops Android holding a message until the phone wakes.
// iPhones ignore channelId.
//
// Every message carries a deep link in data.url, e.g. myfettle://sessions/123.
// The app opens it when the notification is tapped.
//
// Optional secret EXPO_ACCESS_TOKEN: needed only if "enhanced push security"
// is switched on for the project in Expo.

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const ANDROID_CHANNEL_ID = "default";
// Expo says receipts are ready about 15 minutes after the send, and keeps
// them for a day.
const RECEIPT_WAIT_MS = 15 * 60 * 1000;
const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const APP_SCHEME = "myfettle://";

export type PushPreference =
  | "session_reminders"
  | "booking_updates"
  | "payment_reminders"
  | "credit_updates";

export interface PushMessage {
  title: string;
  body: string;
  /** Path inside the app, e.g. "sessions/123" → myfettle://sessions/123 */
  path: string;
  data?: Record<string, unknown>;
}

// deno-lint-ignore no-explicit-any
type SupabaseAdmin = any;

const log = (step: string, details?: unknown) =>
  console.log(`[PUSH] ${step}${details ? ` - ${JSON.stringify(details)}` : ""}`);

// Enough of a token to find it in device_tokens, without logging all of it.
const tokenTail = (token: string) => token.slice(-10);

function expoHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const accessToken = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

export function deepLink(path: string): string {
  return APP_SCHEME + path.replace(/^\/+/, "");
}

export const sessionLink = (appointmentId: string | number) => `sessions/${appointmentId}`;

// The user's id for a client email (profiles.email), or null.
export async function userIdForEmail(admin: SupabaseAdmin, email: string): Promise<string | null> {
  const trimmed = (email ?? "").trim();
  if (!trimmed) return null;
  try {
    for (const candidate of new Set([trimmed, trimmed.toLowerCase()])) {
      const { data } = await admin.from("profiles").select("user_id").eq("email", candidate).limit(1);
      if (data && data.length > 0) return data[0].user_id as string;
    }
  } catch (e) {
    log("profile lookup failed", { error: String(e).slice(0, 200) });
  }
  return null;
}

async function wantsPush(admin: SupabaseAdmin, userId: string, pref: PushPreference): Promise<boolean> {
  try {
    const { data } = await admin
      .from("profiles").select("notification_preferences").eq("user_id", userId).maybeSingle();
    const prefs = (data?.notification_preferences ?? {}) as Record<string, unknown>;
    return prefs[pref] !== false;
  } catch (_e) {
    return true; // column missing (migration not applied yet): default on
  }
}

// Push to every device of one user. Returns how many devices accepted it.
export async function sendPushToUser(
  admin: SupabaseAdmin,
  userId: string,
  pref: PushPreference,
  message: PushMessage,
): Promise<number> {
  try {
    if (!(await wantsPush(admin, userId, pref))) return 0;
    const { data: rows, error } = await admin
      .from("device_tokens").select("expo_push_token").eq("user_id", userId);
    if (error || !rows || rows.length === 0) return 0;
    const tokens: string[] = rows.map((r: { expo_push_token: string }) => r.expo_push_token);
    return await sendToTokens(admin, tokens, message);
  } catch (e) {
    log("sendPushToUser failed", { error: String(e).slice(0, 200) });
    return 0;
  }
}

// Same, addressed by the client's email (what Acuity knows them by).
export async function sendPushToEmail(
  admin: SupabaseAdmin,
  email: string,
  pref: PushPreference,
  message: PushMessage,
): Promise<number> {
  const userId = await userIdForEmail(admin, email);
  if (!userId) return 0;
  return await sendPushToUser(admin, userId, pref, message);
}

async function sendToTokens(admin: SupabaseAdmin, tokens: string[], message: PushMessage): Promise<number> {
  const headers = expoHeaders();

  let delivered = 0;
  // Expo accepts up to 100 messages per request.
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const payload = batch.map((to) => ({
      to,
      title: message.title,
      body: message.body,
      sound: "default",
      channelId: ANDROID_CHANNEL_ID,
      priority: "high",
      data: { ...(message.data ?? {}), url: deepLink(message.path) },
    }));
    const resp = await fetch(EXPO_PUSH_URL, { method: "POST", headers, body: JSON.stringify(payload) });
    if (!resp.ok) {
      log("Expo push request failed", { status: resp.status, body: (await resp.text()).slice(0, 1000) });
      continue;
    }
    const result = await resp.json();
    if (result?.errors) log("Expo push request returned errors", { errors: result.errors });
    const tickets: Array<{ status: string; id?: string; message?: string; details?: { error?: string } }> =
      result?.data ?? [];
    const dead: string[] = [];
    const pending: Array<{ ticket_id: string; expo_push_token: string }> = [];
    tickets.forEach((t, idx) => {
      if (t.status === "ok") {
        delivered++;
        if (t.id) pending.push({ ticket_id: t.id, expo_push_token: batch[idx] });
        return;
      }
      log("Expo ticket error", { error: t.details?.error, message: t.message, token: tokenTail(batch[idx] ?? "") });
      if (t.details?.error === "DeviceNotRegistered") dead.push(batch[idx]);
    });
    if (pending.length > 0) {
      // Best-effort: without the table (migration not applied yet) receipts
      // just aren't checked.
      const { error } = await admin.from("push_tickets").insert(pending);
      if (error) log("push_tickets insert failed", { error: error.message });
    }
    if (dead.length > 0) {
      await admin.from("device_tokens").delete().in("expo_push_token", dead);
      log("Removed tokens Expo reported as not registered", { count: dead.length });
    }
  }
  return delivered;
}

// Record that a reminder was pushed. False if it had already been recorded
// (so the caller skips it), true if this call recorded it.
export async function markPushedOnce(
  admin: SupabaseAdmin,
  userId: string,
  kind: string,
  ref: string,
): Promise<boolean> {
  try {
    const { error } = await admin.from("push_sends").insert({ user_id: userId, kind, ref });
    if (!error) return true;
    if (error.code === "23505") return false; // already sent
    log("push_sends insert failed", { error: error.message });
    return false; // can't record it: skip rather than risk repeats every run
  } catch (_e) {
    return false;
  }
}

export interface ReceiptCheck {
  checked: number;
  errors: number;
}

// Read Expo's receipts for the tickets that are old enough, log every error
// and remove tokens that are no longer registered. Best-effort: never throws.
export async function checkPushReceipts(admin: SupabaseAdmin, now: Date = new Date()): Promise<ReceiptCheck> {
  const out: ReceiptCheck = { checked: 0, errors: 0 };
  try {
    // Receipts Expo no longer has.
    await admin.from("push_tickets").delete()
      .lt("created_at", new Date(now.getTime() - RECEIPT_MAX_AGE_MS).toISOString());

    const { data: rows, error } = await admin
      .from("push_tickets").select("ticket_id, expo_push_token")
      .lt("created_at", new Date(now.getTime() - RECEIPT_WAIT_MS).toISOString())
      .limit(1000);
    if (error || !rows || rows.length === 0) return out;

    const tokenByTicket = new Map<string, string>(
      rows.map((r: { ticket_id: string; expo_push_token: string }) => [r.ticket_id, r.expo_push_token]),
    );
    const ids = [...tokenByTicket.keys()];
    // Expo accepts up to 1000 ids per request; 300 keeps each call small.
    for (let i = 0; i < ids.length; i += 300) {
      const batch = ids.slice(i, i + 300);
      const resp = await fetch(EXPO_RECEIPTS_URL, {
        method: "POST",
        headers: expoHeaders(),
        body: JSON.stringify({ ids: batch }),
      });
      if (!resp.ok) {
        log("Expo receipts request failed", { status: resp.status, body: (await resp.text()).slice(0, 1000) });
        continue; // leave the rows for the next run
      }
      const receipts: Record<string, { status: string; message?: string; details?: { error?: string } }> =
        (await resp.json())?.data ?? {};
      const done = Object.keys(receipts);
      const dead: string[] = [];
      for (const id of done) {
        const r = receipts[id];
        out.checked++;
        if (r.status === "ok") continue;
        out.errors++;
        const token = tokenByTicket.get(id) ?? "";
        log("Expo receipt error", { error: r.details?.error, message: r.message, token: tokenTail(token) });
        if (r.details?.error === "DeviceNotRegistered" && token) dead.push(token);
      }
      if (dead.length > 0) {
        await admin.from("device_tokens").delete().in("expo_push_token", dead);
        log("Removed tokens Expo reported as not registered", { count: dead.length });
      }
      // Ids Expo didn't answer for stay until they are a day old.
      if (done.length > 0) await admin.from("push_tickets").delete().in("ticket_id", done);
    }
  } catch (e) {
    log("checkPushReceipts failed", { error: String(e).slice(0, 200) });
  }
  return out;
}
