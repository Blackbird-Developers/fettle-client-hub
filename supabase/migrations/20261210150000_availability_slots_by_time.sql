-- Open times in the next 14 days by day of the week (Monday first) x
-- morning / afternoon / evening: 21 counts, in the order of
-- supabase/functions/_shared/timeSlots.ts. Null on snapshots taken before
-- this column existed.
ALTER TABLE public.availability_snapshots
  ADD COLUMN IF NOT EXISTS slots_by_time_14d INTEGER[]
  CHECK (slots_by_time_14d IS NULL OR cardinality(slots_by_time_14d) = 21);
