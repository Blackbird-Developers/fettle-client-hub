-- Daily counts of each bookable therapist's open times, for the admin
-- Availability page's "Availability vs bookings" view
-- (supabase/functions/admin-availability). Acuity only reports availability
-- as it is now, so a scheduled job records it every morning and the history
-- starts with the first run.
--
-- No client data: therapist names and counts only. RLS is on with no
-- policies, so only the service role (the edge function) reads or writes it.
-- Rows older than 400 days are deleted by the job.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.availability_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  taken_at TIMESTAMP WITH TIME ZONE NOT NULL,
  -- Dublin date of taken_at.
  taken_on DATE NOT NULL,
  -- fettleschema.therapists_duplicate id, and the name at the time.
  therapist_id TEXT NOT NULL,
  therapist TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('individual', 'couples', 'youth', 'psychologist')),
  calendar_id INTEGER,
  -- Open times from the snapshot to the end of day 7 / day 14 (Dublin),
  -- with the booking wizard's rules (30 minutes' notice; psychologists 3
  -- days' notice and weekdays only).
  slots_7d INTEGER NOT NULL CHECK (slots_7d >= 0),
  slots_14d INTEGER NOT NULL CHECK (slots_14d >= 0),
  days_open_14d INTEGER NOT NULL CHECK (days_open_14d >= 0),
  morning_14d INTEGER NOT NULL CHECK (morning_14d >= 0),
  afternoon_14d INTEGER NOT NULL CHECK (afternoon_14d >= 0),
  evening_14d INTEGER NOT NULL CHECK (evening_14d >= 0),
  -- The same 14 days by day of the week (Monday first) x morning / afternoon
  -- / evening: 21 counts (supabase/functions/_shared/timeSlots.ts).
  slots_by_time_14d INTEGER[] CHECK (slots_by_time_14d IS NULL OR cardinality(slots_by_time_14d) = 21),
  -- Within about two months, else null.
  first_slot_at TIMESTAMP WITH TIME ZONE,
  -- Acuity couldn't be read for this one; the counts are 0 and not used.
  error TEXT CHECK (char_length(error) <= 200),
  UNIQUE (taken_at, therapist_id, service)
);

-- For a table created before slots_by_time_14d was added.
ALTER TABLE public.availability_snapshots
  ADD COLUMN IF NOT EXISTS slots_by_time_14d INTEGER[]
  CHECK (slots_by_time_14d IS NULL OR cardinality(slots_by_time_14d) = 21);

CREATE INDEX IF NOT EXISTS availability_snapshots_taken_on_idx
  ON public.availability_snapshots (taken_on);

ALTER TABLE public.availability_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.availability_snapshots FROM anon, authenticated;
GRANT ALL ON public.availability_snapshots TO service_role;
