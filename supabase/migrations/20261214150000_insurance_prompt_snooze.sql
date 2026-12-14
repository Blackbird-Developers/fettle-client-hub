-- Dashboard insurance question: "Not now" puts it off for 30 days on every
-- device the member uses, not only the browser where they pressed it.
-- Members already update their own profile row (RLS "Users can update their
-- own profile"), so no new policy is needed.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS insurance_prompt_snoozed_until TIMESTAMPTZ;

COMMENT ON COLUMN public.profiles.insurance_prompt_snoozed_until IS
  'When the dashboard insurance question may show again after "Not now". NULL = not put off.';
