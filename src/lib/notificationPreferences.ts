import { supabase } from "@/integrations/supabase/client";

// Push notifications in the MyFettle app.
//
// Saved in profiles.notification_preferences (jsonb). The edge functions read
// it in supabase/functions/_shared/push.ts before every push: a missing key, or
// anything other than `false`, counts as on. Emails don't read it, so these
// settings only change what the app on the client's phone shows.
//
// device_tokens holds one row per installed app (registered by the app), so a
// client with no row there has nothing these settings could change.
//
// Neither the column nor device_tokens is in the generated Supabase types yet,
// so the client is loosely cast (same approach as useTherapistReviews).

export const NOTIFICATION_PREFERENCE_KEYS = [
  "session_reminders",
  "booking_updates",
  "payment_reminders",
  "credit_updates",
] as const;

export type NotificationPreferenceKey = (typeof NOTIFICATION_PREFERENCE_KEYS)[number];
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

export const NOTIFICATION_PREFERENCE_COPY: Record<
  NotificationPreferenceKey,
  { label: string; description: string }
> = {
  session_reminders: {
    label: "Session reminders",
    description: "24 hours and 1 hour before each session",
  },
  booking_updates: {
    label: "Booking updates",
    description: "When a session is booked or moved",
  },
  payment_reminders: {
    label: "Payment reminders",
    description: "When an upcoming session still needs paying",
  },
  credit_updates: {
    label: "Bundle updates",
    description: "When you've used all the sessions in a bundle",
  },
};

export interface AppNotificationSettings {
  /** True when the client has the MyFettle app on at least one phone. */
  hasApp: boolean;
  /** The stored jsonb as it is, so keys this page doesn't know are kept. */
  raw: Record<string, unknown>;
  preferences: NotificationPreferences;
}

interface LooseResult<T> {
  data: T | null;
  error: unknown;
  count?: number | null;
}

interface LooseQuery<T> extends PromiseLike<LooseResult<T>> {
  select(columns: string, options?: { count?: "exact"; head?: boolean }): LooseQuery<T>;
  update(values: Record<string, unknown>): LooseQuery<T>;
  eq(column: string, value: string): LooseQuery<T>;
  maybeSingle(): LooseQuery<T>;
}

interface LooseDb {
  from<T = unknown>(table: string): LooseQuery<T>;
}

const db = () => supabase as unknown as LooseDb;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Same rule as wantsPush in _shared/push.ts: only an explicit false is off. */
export function readNotificationPreferences(raw: unknown): NotificationPreferences {
  const stored = asObject(raw);
  return Object.fromEntries(
    NOTIFICATION_PREFERENCE_KEYS.map((key) => [key, stored[key] !== false]),
  ) as NotificationPreferences;
}

/** The value to store after one switch changes: all four keys written out. */
export function withNotificationPreference(
  raw: Record<string, unknown>,
  key: NotificationPreferenceKey,
  on: boolean,
): Record<string, unknown> {
  return { ...raw, ...readNotificationPreferences(raw), [key]: on };
}

export async function fetchAppNotificationSettings(userId: string): Promise<AppNotificationSettings> {
  const [devices, profile] = await Promise.all([
    db().from("device_tokens").select("id", { count: "exact", head: true }).eq("user_id", userId),
    db()
      .from<{ notification_preferences: unknown }>("profiles")
      .select("notification_preferences")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  if (devices.error) throw devices.error;
  if (profile.error) throw profile.error;

  const raw = asObject(profile.data?.notification_preferences);
  return {
    hasApp: (devices.count ?? 0) > 0,
    raw,
    preferences: readNotificationPreferences(raw),
  };
}

export async function saveNotificationPreferences(
  userId: string,
  next: Record<string, unknown>,
): Promise<void> {
  const { data, error } = await db()
    .from<{ notification_preferences: unknown }[]>("profiles")
    .update({ notification_preferences: next })
    .eq("user_id", userId)
    .select("notification_preferences");
  if (error) throw error;
  // RLS lets a client update only their own row; no row back means nothing saved.
  if (!data || data.length === 0) throw new Error("Your profile could not be found");
}
