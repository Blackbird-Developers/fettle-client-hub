// Data for the therapist area (/therapist) and Admin > Therapist access.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type {
  AttendanceStatus,
  ClientHistoryResponse,
  CommentsResponse,
  ScheduleResponse,
  SessionAttendance,
  TherapistComment,
} from "@/lib/therapistArea";

const FUNCTION_TIMEOUT_MS = 30_000;

/** Calls one of our edge functions as the signed-in user. Throws an Error
 *  carrying the function's own message when it answers with one. */
async function callFunction<T>(
  name: string,
  options: { method?: "GET" | "POST" | "DELETE"; query?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error("Please sign in again.");

  const query = options.query ? `?${new URLSearchParams(options.query)}` : "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FUNCTION_TIMEOUT_MS);
  try {
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}${query}`, {
      method: options.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const message = data && typeof data.error === "string" ? data.error : `Request failed (${response.status})`;
      throw new Error(message);
    }
    return data as T;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("This is taking too long. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export interface TherapistAccount {
  calendar_id: number;
  calendar_name: string | null;
}

/** The signed-in user's therapist link, or null when they aren't a therapist. */
export function useTherapistAccount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["therapist-account", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<TherapistAccount | null> => {
      const { data, error } = await supabase
        .from("therapist_accounts")
        .select("calendar_id, calendar_name")
        .eq("user_id", user!.id)
        .maybeSingle();
      // Before the migration is applied the table is missing: treat as "not a therapist".
      if (error) return null;
      return data;
    },
  });
}

export function useTherapistSchedule(range: { from: string; to: string }, enabled = true) {
  return useQuery({
    queryKey: ["therapist-schedule", range.from, range.to],
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    queryFn: () =>
      callFunction<ScheduleResponse>("therapist-portal", { query: { action: "schedule", from: range.from, to: range.to } }),
  });
}

/** Sessions with the client of one booking. Asked for by booking ID, so the
 *  browser never holds a client key (built from email or phone). */
export function useTherapistClient(appointmentId: number | null) {
  return useQuery({
    queryKey: ["therapist-client", appointmentId],
    enabled: appointmentId !== null,
    staleTime: 5 * 60_000,
    queryFn: () =>
      callFunction<ClientHistoryResponse>("therapist-portal", {
        query: { action: "client", appointment: String(appointmentId) },
      }),
  });
}

/** This therapist's notes about the client of one booking, asked for by
 *  booking ID like the client history. */
export function useTherapistComments(appointmentId: number | null) {
  return useQuery({
    queryKey: ["therapist-comments", appointmentId],
    enabled: appointmentId !== null,
    staleTime: 60_000,
    queryFn: () =>
      callFunction<CommentsResponse>("therapist-portal", {
        query: { action: "comments", appointment: String(appointmentId) },
      }),
  });
}

/** Marks a session attended, no-show or late cancellation. */
export function useMarkAttendance() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { appointmentId: number; status: AttendanceStatus }) =>
      callFunction<{ attendance: SessionAttendance }>("therapist-portal", {
        method: "POST",
        body: { action: "attendance", ...input },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["therapist-schedule"] }),
  });
}

/** Sends the care team a note about a session's client. */
export function useAddComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { appointmentId: number; body: string }) =>
      callFunction<{ comment: TherapistComment }>("therapist-portal", {
        method: "POST",
        body: { action: "comment", ...input },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["therapist-comments"] });
      queryClient.invalidateQueries({ queryKey: ["therapist-schedule"] });
    },
  });
}

export function useDeleteComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) =>
      callFunction<{ ok: true }>("therapist-portal", { method: "POST", body: { action: "delete-comment", commentId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["therapist-comments"] });
      queryClient.invalidateQueries({ queryKey: ["therapist-schedule"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Admin > Therapist access
// ---------------------------------------------------------------------------

export interface LinkedTherapist {
  userId: string;
  calendarId: number;
  calendarName: string | null;
  linkedAt: string;
  email: string | null;
  name: string | null;
}

export interface AcuityCalendarOption {
  id: number;
  name: string;
  email: string | null;
}

export interface TherapistAccessResponse {
  therapists: LinkedTherapist[];
  calendars: AcuityCalendarOption[];
  calendarsError: string | null;
}

const ACCESS_KEY = ["admin-therapist-access"];

export function useTherapistAccess() {
  return useQuery({
    queryKey: ACCESS_KEY,
    queryFn: () => callFunction<TherapistAccessResponse>("admin-therapist-access"),
  });
}

export interface LinkTherapistInput {
  email: string;
  calendarId: number;
  calendarName: string;
  sendSetupEmail: boolean;
}

export function useLinkTherapist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LinkTherapistInput) =>
      callFunction<{ linked: boolean; created: boolean; emailSent: boolean }>("admin-therapist-access", {
        method: "POST",
        body: input,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACCESS_KEY }),
  });
}

export function useUnlinkTherapist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      callFunction<{ unlinked: boolean }>("admin-therapist-access", { method: "DELETE", body: { userId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACCESS_KEY }),
  });
}
