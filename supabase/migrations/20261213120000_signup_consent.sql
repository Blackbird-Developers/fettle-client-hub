-- Record the consent a client gives on the sign-up form in public.user_consent:
-- the privacy policy and terms (one required tick) and marketing (optional).
--
-- Since email verification was added (24 Dec 2025) there is no session at
-- sign-up, so the browser could no longer write these rows itself (RLS needs
-- auth.uid()) and none were recorded. The form now sends its ticks in the
-- sign-up metadata, as raw_user_meta_data.consent (src/lib/signupConsent.ts),
-- and this trigger, which already runs for every new auth user, writes them.
--
-- Only a JSON true counts as consent. Google sign-ups carry no consent
-- metadata, so they get no rows here. A failure to record consent is logged
-- and never blocks the sign-up itself.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  names RECORD;
  v_consent JSONB := NEW.raw_user_meta_data -> 'consent';
  v_kind TEXT;
BEGIN
  SELECT * INTO names FROM public.extract_user_names(NEW.raw_user_meta_data);

  INSERT INTO public.profiles (user_id, email, first_name, last_name)
  VALUES (NEW.id, NEW.email, names.first_name, names.last_name)
  ON CONFLICT (user_id) DO NOTHING;

  PERFORM public.ensure_referral_code(NEW.id);
  PERFORM public.link_referral(
    NEW.id, NEW.email, names.first_name, NEW.raw_user_meta_data ->> 'referral_code'
  );

  IF jsonb_typeof(v_consent) = 'object' THEN
    BEGIN
      FOREACH v_kind IN ARRAY ARRAY['privacy_policy', 'terms_of_service', 'marketing'] LOOP
        IF v_consent -> v_kind = 'true'::jsonb THEN
          INSERT INTO public.user_consent (user_id, consent_type, consented, consented_at, user_agent)
          VALUES (NEW.id, v_kind, true, now(), left(v_consent ->> 'user_agent', 500))
          ON CONFLICT (user_id, consent_type) DO NOTHING;
        END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'handle_new_user: sign-up consent not recorded for %: %', NEW.id, SQLERRM;
    END;
  END IF;

  RETURN NEW;
END;
$$;
