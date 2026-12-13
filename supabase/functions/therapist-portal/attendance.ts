// Attendance and notes for the care team in the therapist area. Pure
// functions only (tested in attendance.test.ts); index.ts reads and writes.
//
// Attendance is saved in the hub (session_attendance) and, where it is safe,
// as the label the care team already uses on the Acuity booking. Acuity's API
// takes exactly one label per booking and has no documented way to remove
// one, so:
//   - a booking that already carries a label other than an attendance label
//     (such as "Card Declined") keeps it, and only the hub records attendance;
//   - attendance can be changed (say from Attended to No-show) but not
//     cleared.
//
// PRIVACY: notices for the care team carry the client's name and email, as
// other admin notifications do. Never log them.

export type AttendanceStatus = "attended" | "no_show" | "late_cancel";

export const ATTENDANCE_STATUSES: readonly AttendanceStatus[] = ["attended", "no_show", "late_cancel"];

/** Words for each status, used in the therapist area and in staff notices. */
export const ATTENDANCE_TEXT: Record<AttendanceStatus, string> = {
  attended: "Attended",
  no_show: "No-show",
  late_cancel: "Late cancellation",
};

/** The Acuity labels Fettle's care team already uses for each status. Ids are
 *  from the live account (read from the acuity_appointments mirror, Dec 2026). */
export const ATTENDANCE_LABELS: Record<AttendanceStatus, { id: number; name: string }> = {
  attended: { id: 4872645, name: "Completed" },
  no_show: { id: 8603562, name: "NO SHOW" },
  late_cancel: { id: 8695184, name: "late cancel" },
};

/** "Checked In": an older label that also means the client came. */
const CHECKED_IN_LABEL_ID = 4872644;

/** Labels that only say whether the client came, so marking attendance may
 *  replace them. Any other label belongs to the care team and is kept. */
const ATTENDANCE_ONLY_LABEL_IDS = new Set<number>([
  ...Object.values(ATTENDANCE_LABELS).map((label) => label.id),
  CHECKED_IN_LABEL_ID,
]);

/** Attendance can be marked up to this long after the session. */
export const MARK_WITHIN_DAYS = 60;
/** A late cancellation can be marked from this long before the start. */
export const LATE_CANCEL_OPENS_HOURS = 24;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type AcuitySync = "synced" | "kept_label" | "failed";

export interface SessionAttendance {
  status: AttendanceStatus;
  /** "hub": a therapist marked it here. "acuity": read from the booking's
   *  label or Acuity's own no-show flag. */
  source: "hub" | "acuity";
  markedAt: string | null;
  /** How the Acuity label went when it was marked here. */
  acuitySync: AcuitySync | null;
  /** The care team's label Acuity kept, when acuitySync is "kept_label". */
  keptLabel: string | null;
}

/** A session_attendance row, as index.ts selects it. */
export interface AttendanceRow {
  appointment_id: number;
  status: string;
  marked_at: string;
  acuity_sync: string | null;
  acuity_kept_label: string | null;
}

export interface AcuityLabel {
  id?: number | null;
  name?: string | null;
}

export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === "string" && (ATTENDANCE_STATUSES as readonly string[]).includes(value);
}

function isAcuitySync(value: unknown): value is AcuitySync {
  return value === "synced" || value === "kept_label" || value === "failed";
}

function normaliseLabel(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
}

/** The status one label stands for, or null for the care team's other labels. */
function labelStatus(label: AcuityLabel): AttendanceStatus | null {
  const id = Number(label.id);
  for (const status of ATTENDANCE_STATUSES) {
    if (ATTENDANCE_LABELS[status].id === id) return status;
  }
  if (id === CHECKED_IN_LABEL_ID) return "attended";
  switch (normaliseLabel(label.name)) {
    case "completed":
    case "checked in":
      return "attended";
    case "no show":
      return "no_show";
    case "late cancel":
    case "late cancellation":
      return "late_cancel";
    default:
      return null;
  }
}

/** Whether a label name is one of the attendance labels (shown as the
 *  attendance badge rather than as a label of its own). */
export function isAttendanceLabel(name: string): boolean {
  return labelStatus({ name }) !== null;
}

/** The status the booking already shows in Acuity, if any. */
export function statusFromAcuity(labels: AcuityLabel[] | null | undefined, noShow?: boolean | null): AttendanceStatus | null {
  for (const label of labels ?? []) {
    const status = labelStatus(label);
    if (status) return status;
  }
  return noShow ? "no_show" : null;
}

/** What a session shows: what the therapist marked here, else what Acuity says. */
export function sessionAttendance(
  row: AttendanceRow | undefined,
  labels: AcuityLabel[] | null | undefined,
  noShow?: boolean | null,
): SessionAttendance | null {
  if (row && isAttendanceStatus(row.status)) {
    return {
      status: row.status,
      source: "hub",
      markedAt: row.marked_at,
      acuitySync: isAcuitySync(row.acuity_sync) ? row.acuity_sync : null,
      keptLabel: row.acuity_kept_label ?? null,
    };
  }
  const status = statusFromAcuity(labels, noShow);
  return status ? { status, source: "acuity", markedAt: null, acuitySync: null, keptLabel: null } : null;
}

/**
 * Why a status can't be marked yet (or any more), or null when it can.
 * The therapist area uses the same rule to grey out buttons.
 */
export function attendanceBlocked(
  status: AttendanceStatus,
  input: { startMs: number; nowMs: number; canceled: boolean },
): string | null {
  const { startMs, nowMs, canceled } = input;
  if (!Number.isFinite(startMs)) return "This booking has no start time.";
  if (nowMs - startMs > MARK_WITHIN_DAYS * DAY_MS) {
    return `Attendance can be marked up to ${MARK_WITHIN_DAYS} days after the session.`;
  }
  if (status === "late_cancel") {
    return nowMs < startMs - LATE_CANCEL_OPENS_HOURS * HOUR_MS
      ? `A late cancellation can be marked from ${LATE_CANCEL_OPENS_HOURS} hours before the session.`
      : null;
  }
  if (status === "attended" && canceled) return "This booking was cancelled in Acuity, so it can't be marked as attended.";
  if (nowMs < startMs) return "You can mark this once the session has started.";
  return null;
}

export type LabelPlan =
  | { kind: "set"; labelId: number }
  | { kind: "unchanged" }
  | { kind: "keep"; label: string };

/** What to do with the booking's Acuity label for a new status. */
export function planLabelChange(current: AcuityLabel[] | null | undefined, status: AttendanceStatus): LabelPlan {
  const labels = current ?? [];
  const other = labels.find((label) => !ATTENDANCE_ONLY_LABEL_IDS.has(Number(label.id)));
  if (other) return { kind: "keep", label: (other.name ?? "").trim().slice(0, 100) || "another label" };
  const target = ATTENDANCE_LABELS[status].id;
  if (labels.length === 1 && Number(labels[0].id) === target) return { kind: "unchanged" };
  return { kind: "set", labelId: target };
}

/** Whether Acuity's reply to the update shows the label in place. */
export function labelApplied(reply: unknown, labelId: number): boolean {
  if (!reply || typeof reply !== "object") return false;
  const labels = (reply as { labels?: unknown }).labels;
  return Array.isArray(labels) && labels.some((label) => Number((label as AcuityLabel)?.id) === labelId);
}

// ---------------------------------------------------------------------------
// Notes for the care team
// ---------------------------------------------------------------------------

export const COMMENT_MAX = 1000;
/** Most notes one therapist account can send in 24 hours. */
export const COMMENTS_PER_DAY = 30;

export function cleanComment(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Write a note first." };
  const text = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return { ok: false, error: "Write a note first." };
  if (text.length > COMMENT_MAX) return { ok: false, error: `Notes can be up to ${COMMENT_MAX} characters.` };
  return { ok: true, text };
}

export interface TherapistComment {
  id: string;
  appointmentId: number;
  sessionStart: string | null;
  body: string;
  createdAt: string;
  /** Written from this account, so it can delete it. */
  mine: boolean;
}

/** A session_comments row, as index.ts selects it. */
export interface CommentRow {
  id: string;
  appointment_id: number;
  session_start: string | null;
  author_id: string | null;
  body: string;
  created_at: string;
}

export function toComments(rows: CommentRow[], callerId: string): TherapistComment[] {
  return [...rows]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .map((row) => ({
      id: row.id,
      appointmentId: Number(row.appointment_id),
      sessionStart: row.session_start,
      body: row.body,
      createdAt: row.created_at,
      mine: row.author_id === callerId,
    }));
}

export interface CommentsResponse {
  comments: TherapistComment[];
}

// ---------------------------------------------------------------------------
// Requests (POST)
// ---------------------------------------------------------------------------

export type PortalRequest =
  | { action: "attendance"; appointmentId: number; status: AttendanceStatus }
  | { action: "comment"; appointmentId: number; body: string }
  | { action: "delete-comment"; commentId: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function appointmentIdFrom(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parsePortalRequest(body: unknown): { ok: true; request: PortalRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send a JSON body." };
  const input = body as Record<string, unknown>;
  switch (input.action) {
    case "attendance": {
      const appointmentId = appointmentIdFrom(input.appointmentId);
      if (!appointmentId) return { ok: false, error: "Unknown booking." };
      if (!isAttendanceStatus(input.status)) return { ok: false, error: "Choose attended, no-show or late cancellation." };
      return { ok: true, request: { action: "attendance", appointmentId, status: input.status } };
    }
    case "comment": {
      const appointmentId = appointmentIdFrom(input.appointmentId);
      if (!appointmentId) return { ok: false, error: "Unknown booking." };
      const cleaned = cleanComment(input.body);
      if (cleaned.ok === false) return cleaned;
      return { ok: true, request: { action: "comment", appointmentId, body: cleaned.text } };
    }
    case "delete-comment": {
      if (typeof input.commentId !== "string" || !UUID_RE.test(input.commentId)) return { ok: false, error: "Unknown note." };
      return { ok: true, request: { action: "delete-comment", commentId: input.commentId } };
    }
    default:
      return { ok: false, error: "Unknown action" };
  }
}

// ---------------------------------------------------------------------------
// Notices for the care team (admin_notifications)
// ---------------------------------------------------------------------------

export interface StaffNotice {
  kind: "therapist_attendance" | "therapist_comment";
  dedupe_key: string;
  title: string;
  body: string;
  client_email: string | null;
  client_name: string | null;
  details: Record<string, unknown>;
}

/** "Mon 14 Dec, 10:00" in Dublin time. */
export function sessionLabel(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "an unknown time";
  const parts = new Intl.DateTimeFormat("en-IE", {
    timeZone: "Europe/Dublin",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}, ${part("hour")}:${part("minute")}`;
}

export function attendanceDedupeKey(appointmentId: number, status: AttendanceStatus): string {
  return `therapist_attendance:${appointmentId}:${status}`;
}

export function commentDedupeKey(commentId: string): string {
  return `therapist_comment:${commentId}`;
}

function acuityLabelLine(sync: AcuitySync, keptLabel: string | null, status: AttendanceStatus): string {
  if (sync === "synced") return `Set to "${ATTENDANCE_LABELS[status].name}"`;
  if (sync === "kept_label") return `Not changed: the booking keeps its "${keptLabel ?? "other"}" label`;
  return "Not changed: Acuity didn't take the label";
}

interface NoticeContext {
  appointmentId: number;
  calendarId: number;
  therapist: string;
  clientName: string;
  clientEmail: string | null;
  sessionStart: string;
}

/** The care team hears about no-shows and late cancellations, not attended sessions. */
export function attendanceNotice(
  input: NoticeContext & { status: AttendanceStatus; acuitySync: AcuitySync; keptLabel: string | null },
): StaffNotice | null {
  if (input.status === "attended") return null;
  const when = sessionLabel(input.sessionStart);
  const what = input.status === "no_show" ? "a no-show" : "a late cancellation";
  return {
    kind: "therapist_attendance",
    dedupe_key: attendanceDedupeKey(input.appointmentId, input.status),
    title: `${ATTENDANCE_TEXT[input.status]}: ${input.clientName} with ${input.therapist}`.slice(0, 200),
    body: `${input.therapist} marked ${input.clientName}'s session on ${when} as ${what}.`.slice(0, 2000),
    client_email: input.clientEmail,
    client_name: input.clientName,
    details: {
      appointmentId: input.appointmentId,
      calendarId: input.calendarId,
      therapist: input.therapist,
      session: when,
      status: input.status,
      acuityLabel: acuityLabelLine(input.acuitySync, input.keptLabel, input.status),
    },
  };
}

export function commentNotice(input: NoticeContext & { commentId: string; body: string }): StaffNotice {
  return {
    kind: "therapist_comment",
    dedupe_key: commentDedupeKey(input.commentId),
    title: `Note from ${input.therapist} about ${input.clientName}`.slice(0, 200),
    body: input.body.slice(0, 2000),
    client_email: input.clientEmail,
    client_name: input.clientName,
    details: {
      appointmentId: input.appointmentId,
      calendarId: input.calendarId,
      therapist: input.therapist,
      session: sessionLabel(input.sessionStart),
    },
  };
}
