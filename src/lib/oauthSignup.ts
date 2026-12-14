// Google and Apple sign-up can't carry sign-up metadata the way an email
// sign-up does (src/lib/signupConsent.ts), so the sign-up page keeps whichever
// consent boxes were ticked (none is required for them) and the referral code
// here while the person is at Google or Apple. Once they are back and
// signed in, AuthContext sends them to the record_oauth_signup RPC
// (supabase/migrations/20261213150000_oauth_signup_consent.sql) and clears them.

import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { SignupConsentMeta } from "@/lib/signupConsent";

export const OAUTH_SIGNUP_KEY = "fettle:oauth-signup";
/** How long the saved ticks wait for the person to come back from Google or Apple. */
export const OAUTH_SIGNUP_TTL_MS = 60 * 60 * 1000;

export interface PendingOAuthSignup {
  consent: SignupConsentMeta;
  referralCode: string | null;
  savedAt: number;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function savePendingOAuthSignup(
  consent: SignupConsentMeta,
  referralCode: string | null | undefined,
  now: number = Date.now(),
): void {
  const code = referralCode?.trim().toUpperCase() || null;
  const pending: PendingOAuthSignup = { consent, referralCode: code, savedAt: now };
  try {
    storage()?.setItem(OAUTH_SIGNUP_KEY, JSON.stringify(pending));
  } catch {
    // Storage full or blocked: the sign-up still works, without these extras.
  }
}

export function clearPendingOAuthSignup(): void {
  try {
    storage()?.removeItem(OAUTH_SIGNUP_KEY);
  } catch {
    // ignore
  }
}

/** The saved ticks, or null when there are none, they are malformed or too old. */
export function readPendingOAuthSignup(now: number = Date.now()): PendingOAuthSignup | null {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(OAUTH_SIGNUP_KEY) ?? null;
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingOAuthSignup>;
    const fresh =
      typeof parsed.savedAt === "number" && now - parsed.savedAt >= 0 && now - parsed.savedAt <= OAUTH_SIGNUP_TTL_MS;
    if (!fresh || !parsed.consent || typeof parsed.consent !== "object") {
      clearPendingOAuthSignup();
      return null;
    }
    return {
      consent: parsed.consent,
      referralCode: typeof parsed.referralCode === "string" ? parsed.referralCode : null,
      savedAt: parsed.savedAt as number,
    };
  } catch {
    clearPendingOAuthSignup();
    return null;
  }
}

const SOCIAL_PROVIDERS = ["google", "apple"];

/** True when the user has a Google or Apple identity (first or linked). */
export function signedInWithSocial(user: Pick<User, "app_metadata" | "identities">): boolean {
  if (SOCIAL_PROVIDERS.includes(user.app_metadata?.provider)) return true;
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && providers.some((p) => SOCIAL_PROVIDERS.includes(p))) return true;
  return (user.identities ?? []).some((identity) => SOCIAL_PROVIDERS.includes(identity.provider));
}

let inFlight: Promise<void> | null = null;

/**
 * Sends saved sign-up ticks for a signed-in Google or Apple user, once. Kept
 * for a retry if the call fails; cleared when it succeeds. Returns quietly
 * when there is nothing to send.
 */
export function completePendingOAuthSignup(
  user: Pick<User, "app_metadata" | "identities">,
  now: number = Date.now(),
): Promise<void> {
  if (inFlight) return inFlight;
  const pending = readPendingOAuthSignup(now);
  if (!pending || !signedInWithSocial(user)) return Promise.resolve();

  inFlight = (async () => {
    try {
      const { error } = await supabase.rpc("record_oauth_signup", {
        p_consent: pending.consent as unknown as Json,
        p_referral_code: pending.referralCode,
      });
      if (error) {
        console.error("[OAuth sign-up] Couldn't record consent or referral:", error);
        return;
      }
      clearPendingOAuthSignup();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
