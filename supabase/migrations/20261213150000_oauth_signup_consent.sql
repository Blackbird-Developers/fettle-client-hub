-- Google sign-up: record the sign-up form's referral code and any consent
-- boxes the person ticked (Google sign-up doesn't require a tick).
--
-- An email sign-up sends both in its metadata and handle_new_user() records
-- them (20261213120000_signup_consent.sql). Google sign-in can't carry that
-- metadata, so the sign-up page keeps them in the browser while the person
-- is at Google (src/lib/oauthSignup.ts) and, once they are back and signed
-- in, calls this function with them. Unticked boxes record nothing.
--
-- It acts only for the signed-in user (auth.uid()). Consent rows use the
-- same rules as the trigger: only a JSON true counts and an existing row is
-- left as it is. The referral is linked only for an account created in the
-- last hour, so an existing account can't add a referral later, and
-- link_referral() still blocks bad codes, self-referral and a second referral.

CREATE OR REPLACE FUNCTION public.record_oauth_signup(
  p_consent JSONB,
  p_referral_code TEXT DEFAULT NULL
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_user RECORD;
  v_names RECORD;
  v_kind TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'record_oauth_signup: not signed in' USING ERRCODE = '42501';
  END IF;

  SELECT id, email, created_at, raw_user_meta_data INTO v_user
  FROM auth.users WHERE id = v_uid;
  IF NOT FOUND THEN RETURN; END IF;

  IF jsonb_typeof(p_consent) = 'object' THEN
    FOREACH v_kind IN ARRAY ARRAY['privacy_policy', 'terms_of_service', 'marketing'] LOOP
      IF p_consent -> v_kind = 'true'::jsonb THEN
        INSERT INTO public.user_consent (user_id, consent_type, consented, consented_at, user_agent)
        VALUES (v_uid, v_kind, true, now(), left(p_consent ->> 'user_agent', 500))
        ON CONFLICT (user_id, consent_type) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  IF v_user.created_at >= now() - interval '1 hour' THEN
    SELECT * INTO v_names FROM public.extract_user_names(v_user.raw_user_meta_data);
    PERFORM public.link_referral(v_uid, v_user.email, v_names.first_name, p_referral_code);
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_oauth_signup(JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_oauth_signup(JSONB, TEXT) TO authenticated;
