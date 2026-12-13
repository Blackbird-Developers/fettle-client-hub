-- Care team calls are not sessions (13 Dec 2026).
--
-- classifyAppointmentType (functions/admin-customer-insights/logic.ts) read
-- "Fettle After session care call" as therapy, because of the word
-- "session", so the care team's calls counted as therapy sessions in the
-- admin boards, Therapist pay and the insurance list. "Fettle Care Call" and
-- "Talk with Alex" were "unknown". All three are now "excluded", like the
-- free "Let's Talk" consultations.
--
-- The mirror re-classifies rows on each sync, but only inside its 60-day
-- refresh window (REFRESH_PAST_DAYS), so older rows are fixed here. Run it
-- after acuity-appointments-mirror is deployed with the new rule: the old
-- function would set the recent rows back to "therapy" on its next run.
--
-- Same rule as the classifier: the type name, trimmed, contains "care call"
-- or starts with "talk with". category is null for anything that isn't a
-- session (sessionCategory in functions/admin-analytics/logic.ts).
-- Safe to re-run.

UPDATE public.acuity_appointments
SET
  kind = 'excluded',
  category = NULL
WHERE kind <> 'excluded'
  AND (
    btrim(type) ~* 'care call'
    OR btrim(type) ~* '^talk with\y'
  );
