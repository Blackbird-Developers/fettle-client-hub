-- Change log for Admin > Changes (19 Dec 2026).
--
-- One row per change to the website, My Fettle, emails, ads, Acuity or
-- prices, with the figure it should move. The page sets each change against
-- the 14 days before and after it (supabase/functions/admin-changes).
-- Staff log changes from the page; this file adds the changes made since
-- 1 December 2026 so the log has history from the start. Admin-only screens
-- and fixes that clients don't see are left out.
--
-- No client data: what changed, where, and which staff member logged it.
-- Only the admin-changes edge function (service role) reads and writes.

CREATE TABLE IF NOT EXISTS public.site_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The Dublin date it went live. The page leaves this day out of both the
  -- before and the after figures.
  changed_on DATE NOT NULL CHECK (changed_on >= DATE '2020-01-01'),
  area TEXT NOT NULL CHECK (area IN ('website', 'hub', 'email', 'ads', 'acuity', 'prices', 'tracking', 'other')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  details TEXT CHECK (char_length(details) <= 2000),
  -- The page or screen, e.g. '/pricing/ (page 644)'.
  page TEXT CHECK (char_length(page) <= 200),
  -- The figure it should move: an id from supabase/functions/admin-changes/readout.ts.
  metric TEXT CHECK (metric ~ '^[a-z_]{2,40}$'),
  link TEXT CHECK (char_length(link) <= 500 AND link ~ '^https://'),
  -- manual: logged on the page. history: added by this file. github and
  -- wordpress: logged automatically (later).
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'history', 'github', 'wordpress')),
  -- Where an automatic entry came from (e.g. 'github:pr:147'), so it is
  -- never logged twice.
  source_ref TEXT UNIQUE CHECK (char_length(source_ref) <= 100),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_email TEXT CHECK (char_length(created_by_email) <= 320),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  -- Removed from the log by a staff member (kept, so the removal can be undone).
  hidden_at TIMESTAMP WITH TIME ZONE,
  hidden_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS site_changes_changed_on_idx ON public.site_changes (changed_on DESC);

ALTER TABLE public.site_changes ENABLE ROW LEVEL SECURITY;

-- No policies: only the service role reads or writes.
REVOKE ALL ON public.site_changes FROM anon, authenticated;
GRANT ALL ON public.site_changes TO service_role;

-- ---------------------------------------------------------------------------
-- Changes since 1 December 2026
-- ---------------------------------------------------------------------------

INSERT INTO public.site_changes (changed_on, area, title, details, page, metric, link, source, source_ref) VALUES
  ('2026-12-01', 'tracking', 'My Fettle booking steps: the "About you" and time steps are now recorded',
    'Finer booking step figures in My Fettle from this day.', 'My Fettle booking', 'hub_opened',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/49', 'history', 'history:hub-funnel-slot-tracking'),
  ('2026-12-07', 'hub', 'Express checkout (Apple Pay and Google Pay) in My Fettle',
    NULL, 'My Fettle payment step', 'hub_conversion',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/58', 'history', 'history:hub-express-checkout'),
  ('2026-12-07', 'hub', '"Can''t find a time that suits?" offers a free call to clients already seeing that therapist',
    NULL, 'My Fettle booking: choose a time', 'hub_conversion',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/53', 'history', 'history:hub-cant-find-a-time'),
  ('2026-12-07', 'website', 'Express checkout (Apple Pay and Google Pay) on the website''s payment forms',
    'Code Snippet 68. Off switch: deactivate the snippet.', 'Payment forms site-wide', 'website_conversion',
    NULL, 'history', 'history:site-express-checkout'),
  ('2026-12-11', 'tracking', 'Site-wide booking tracker: every booking form on fettle.ie now reports its steps',
    'Code Snippet 69. Website form figures start or jump from this day because more forms are measured, so before and after this day can''t be compared.',
    'All booking forms on fettle.ie', 'website_opened', NULL, 'history', 'history:site-booking-tracker'),
  ('2026-12-12', 'hub', 'Insurance: member declaration and the insurance calculator',
    NULL, 'My Fettle: insurance', 'new_clients',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/88', 'history', 'history:hub-insurance-calculator'),
  ('2026-12-12', 'website', 'Header and home page quiz links fixed',
    NULL, 'Header (template 87) and home page (page 173)', 'website_opened', 'https://fettle.ie/', 'history', 'history:site-header-quiz-links'),
  ('2026-12-13', 'website', 'Insurance calculator card on the Laya, Vhi and Irish Life pages',
    'Also fixed the book therapy scroll on all three, and the Vhi and Irish Life accreditation wording.',
    'Pages 12754, 12760 and 12742', 'new_clients', NULL, 'history', 'history:site-insurer-calculator-card'),
  ('2026-12-13', 'website', 'Our Therapists: new therapist cards (Clear card design)',
    NULL, '/our-therapists/ (page 95)', 'website_booked', 'https://fettle.ie/our-therapists/', 'history', 'history:site-therapist-cards'),
  ('2026-12-13', 'hub', 'Bundle checkout fixes: hand-off from the website, savings shown, return and sync',
    NULL, 'My Fettle bundles', 'hub_conversion',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/105', 'history', 'history:hub-bundle-fixes'),
  ('2026-12-13', 'hub', 'Sign-up consent fixes (email and Google) and "last used" sign-in shown',
    NULL, 'My Fettle sign-up and sign-in', NULL,
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/94', 'history', 'history:hub-signup-consent'),
  ('2026-12-14', 'website', '12 booking link fixes across the site',
    'Links that sent visitors to the wrong or an older booking form.', 'Site-wide', 'website_opened',
    NULL, 'history', 'history:site-booking-link-fixes'),
  ('2026-12-14', 'hub', 'New members: get started steps fixed and a first visit dashboard',
    NULL, 'My Fettle dashboard', 'hub_opened',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/124', 'history', 'history:hub-first-visit-dashboard'),
  ('2026-12-14', 'hub', 'Continue with Apple sign-in',
    NULL, 'My Fettle sign-in', NULL,
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/125', 'history', 'history:hub-apple-sign-in'),
  ('2026-12-14', 'hub', 'Loyalty reward codes retired',
    NULL, 'My Fettle rewards', NULL,
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/127', 'history', 'history:hub-loyalty-retired'),
  ('2026-12-15', 'website', 'Our Therapists: availability check, booking type filters, topic search and matching chips',
    'The "Need help booking?" bar was removed the same day.', '/our-therapists/ (page 95)', 'website_booked',
    'https://fettle.ie/our-therapists/', 'history', 'history:site-therapists-search'),
  ('2026-12-15', 'website', 'Free care call page: new calendar (design D)',
    NULL, '/free-consultation/ (page 10012)', 'free_calls', 'https://fettle.ie/free-consultation/', 'history', 'history:site-free-call-calendar'),
  ('2026-12-15', 'website', 'Home page: My Fettle section above pricing',
    NULL, 'Home page (page 173)', NULL, 'https://fettle.ie/', 'history', 'history:site-home-my-fettle'),
  ('2026-12-15', 'website', 'My Fettle card on the booking thank you screens and in Acuity''s confirmation and reminder emails',
    'Code Snippet 70, and the Acuity confirmation and 24-hour reminder.', 'Thank you screens site-wide', 'hub_opened',
    NULL, 'history', 'history:site-thank-you-my-fettle'),
  ('2026-12-15', 'tracking', 'GA4 counted visits twice: Rank Math''s own GA4 tag switched off',
    'Affects Google Analytics figures only.', 'Site-wide', NULL, NULL, 'history', 'history:site-ga4-double-tag'),
  ('2026-12-15', 'email', 'New design for every My Fettle email',
    NULL, 'My Fettle emails', NULL,
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/128', 'history', 'history:email-new-design'),
  ('2026-12-15', 'email', 'Klaviyo: phone number fixed in flow emails, OCD abandoned cart email 2 paused',
    NULL, 'Klaviyo flows', NULL, NULL, 'history', 'history:email-klaviyo-phone-ocd'),
  ('2026-12-16', 'website', 'Couples counselling page: calendar times fix',
    NULL, 'Couples Counselling (page 74)', 'bookings', NULL, 'history', 'history:site-couples-calendar'),
  ('2026-12-16', 'website', 'Youth therapy page: parent or guardian tick',
    NULL, 'Youth Therapy (page 315)', NULL, NULL, 'history', 'history:site-youth-parent-tick'),
  ('2026-12-16', 'website', 'Booking pop-up: new Details step (design B)',
    'Code Snippet 71. Also stops the free call pop-up covering it.', 'Booking pop-up site-wide', 'website_conversion',
    NULL, 'history', 'history:site-popup-details'),
  ('2026-12-16', 'website', 'Pricing page redesign (design A)',
    NULL, '/pricing/ (page 644)', 'new_clients', 'https://fettle.ie/pricing/', 'history', 'history:site-pricing-redesign'),
  ('2026-12-16', 'ads', 'Session price (EUR 95) added to Google''s pricing data',
    NULL, 'Google', NULL, NULL, 'history', 'history:ads-google-price'),
  ('2026-12-16', 'website', 'Book a Session: skips the intro, and "None of these times suit?" help',
    NULL, '/book-a-session/ (page 14965)', 'website_conversion', NULL, 'history', 'history:site-book-a-session'),
  ('2026-12-16', 'email', 'Bundle running low and used up emails: new wording',
    'For bookings made in My Fettle. Bookings made elsewhere stay in dry run until BUNDLE_EMAILS_LIVE is on.',
    'My Fettle emails', NULL,
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/135', 'history', 'history:email-bundle-wording'),
  ('2026-12-18', 'email', 'Day-7 check-in email switched on',
    'Switched on 17 Dec; the first emails went out on 18 Dec at 10:00 UTC. One in five clients are held out for comparison.',
    'My Fettle emails', 'bookings',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/139', 'history', 'history:email-checkin-live'),
  ('2026-12-18', 'email', 'First-session email switched on, and Klaviyo''s "Completed their first session" flow paused',
    'Sends every 30 minutes after a client''s first session. One in five clients are held out for comparison.',
    'My Fettle emails', 'bookings',
    'https://github.com/Blackbird-Developers/fettle-client-hub/pull/142', 'history', 'history:email-first-session-live')
ON CONFLICT (source_ref) DO NOTHING;
