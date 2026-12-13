// Consent from the sign-up form, sent in the sign-up metadata
// (raw_user_meta_data.consent). With email verification on there is no
// session at sign-up, so the browser can't write user_consent itself; the
// handle_new_user trigger records these instead
// (supabase/migrations/20261213120000_signup_consent.sql). Only `true` counts
// there, so an unticked box records nothing.

export interface SignupConsent {
  /** The one tick for the Privacy Policy and Terms of Service. */
  privacyAndTerms: boolean;
  /** "Send me updates about new services and promotions". */
  marketing: boolean;
}

export interface SignupConsentMeta {
  privacy_policy: boolean;
  terms_of_service: boolean;
  marketing: boolean;
  user_agent: string;
}

/** Longest user agent kept, the same limit the trigger applies. */
export const USER_AGENT_MAX = 500;

export function signupConsentMeta(
  consent: SignupConsent,
  userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
): SignupConsentMeta {
  return {
    privacy_policy: consent.privacyAndTerms === true,
    terms_of_service: consent.privacyAndTerms === true,
    marketing: consent.marketing === true,
    user_agent: (userAgent ?? "").slice(0, USER_AGENT_MAX),
  };
}
