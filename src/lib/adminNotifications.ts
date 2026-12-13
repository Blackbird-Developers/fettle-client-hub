// Notifications for staff, shown under the bell on every admin page. Written
// by edge functions only (see the admin_notifications migration); admins can
// read them and mark them read.

export interface AdminNotification {
  id: string;
  created_at: string;
  kind: string;
  title: string;
  body: string | null;
  client_email: string | null;
  client_name: string | null;
  details: unknown;
  read_at: string | null;
  read_by_email: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Extra facts to show under a notification, as "Label: value" lines. Only
 * the ones staff need to sort the problem out; empty values are skipped.
 */
export function notificationDetailLines(n: Pick<AdminNotification, 'kind' | 'details'>): string[] {
  const d = asRecord(n.details);
  const lines: string[] = [];
  const add = (label: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return;
    lines.push(`${label}: ${String(value)}`);
  };

  if (n.kind === 'bundle_code_refused') {
    add('Code', d.code);
    add('Bundle email in Acuity', d.certificateEmail);
    add('Session type tried', d.appointmentTypeID ? `Acuity type ${d.appointmentTypeID}` : null);
    add('Expires', d.expiration);
    if (Array.isArray(d.acuityErrors) && d.acuityErrors.length > 0) {
      add('Acuity said', d.acuityErrors.join(' · '));
    }
  }
  // From the therapist area: a no-show or late cancellation, or a note.
  if (n.kind === 'therapist_attendance' || n.kind === 'therapist_comment') {
    add('Therapist', d.therapist);
    add('Session', d.session);
    if (n.kind === 'therapist_attendance') add('Acuity label', d.acuityLabel);
  }
  return lines;
}

/** How many the bell shows; the rest are on the Notifications page. */
export const BELL_LIMIT = 10;
export const NOTIFICATIONS_PAGE_SIZE = 25;

/** The first day of admin notifications (the feature went live), where "All time" starts. */
export const NOTIFICATIONS_START = "2026-10-30";

/**
 * Search text made safe for a PostgREST `or(...ilike...)` filter: commas,
 * brackets and wildcards would break or widen the filter, so they're dropped.
 */
export function notificationSearchTerm(raw: string): string {
  return raw.replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function unreadCount(rows: Pick<AdminNotification, 'read_at'>[] | undefined): number {
  return rows ? rows.filter((r) => !r.read_at).length : 0;
}
