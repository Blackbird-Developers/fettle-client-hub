-- Therapist area, stage 2: attendance and notes for the care team.
--
--   session_attendance   what the therapist marked for one Acuity booking:
--                        attended, no_show or late_cancel
--   session_comments     practical notes from a therapist to the care team
--                        about a client (scheduling, payment, follow-up).
--                        Not clinical notes: those are stage 3 and stay off
--                        until Fettle's data protection sign-off.
--
-- Both are written only by the therapist-portal edge function (service
-- role), which checks that the booking is on the caller's own calendar.
-- Attendance is also set as the care team's existing Acuity label where
-- that is safe (see therapist-portal/attendance.ts). No-shows, late
-- cancellations and notes are posted to admin_notifications for the care
-- team.
--
-- Reads: admins can read both; therapists read them through the edge
-- function only. Like the acuity_appointments mirror, rows are keyed by
-- booking and customer key, not by hub account. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.session_attendance (
  -- Acuity appointment id.
  appointment_id BIGINT PRIMARY KEY,
  calendar_id BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('attended', 'no_show', 'late_cancel')),
  marked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  marked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  -- How the Acuity label went: synced, kept_label (the booking already had
  -- another label, which was left alone) or failed.
  acuity_sync TEXT CHECK (acuity_sync IN ('synced', 'kept_label', 'failed')),
  acuity_kept_label TEXT CHECK (char_length(acuity_kept_label) <= 100)
);

CREATE INDEX IF NOT EXISTS session_attendance_calendar_idx
  ON public.session_attendance (calendar_id, marked_at DESC);

CREATE TABLE IF NOT EXISTS public.session_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The Acuity booking the note was written from, and its start time then.
  appointment_id BIGINT NOT NULL,
  session_start TIMESTAMP WITH TIME ZONE,
  calendar_id BIGINT NOT NULL,
  -- Same key as acuity_appointments.customer_key (email, else phone).
  customer_key TEXT NOT NULL CHECK (char_length(customer_key) <= 330),
  author_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_comments_client_idx
  ON public.session_comments (calendar_id, customer_key, created_at DESC);
CREATE INDEX IF NOT EXISTS session_comments_appointment_idx
  ON public.session_comments (appointment_id);

ALTER TABLE public.session_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view session attendance" ON public.session_attendance;
CREATE POLICY "Admins can view session attendance"
ON public.session_attendance
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

DROP POLICY IF EXISTS "Admins can view session comments" ON public.session_comments;
CREATE POLICY "Admins can view session comments"
ON public.session_comments
FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND ur.role::text = 'admin'));

REVOKE ALL ON public.session_attendance FROM anon, authenticated;
REVOKE ALL ON public.session_comments FROM anon, authenticated;
GRANT SELECT ON public.session_attendance TO authenticated;
GRANT SELECT ON public.session_comments TO authenticated;
GRANT ALL ON public.session_attendance TO service_role;
GRANT ALL ON public.session_comments TO service_role;
