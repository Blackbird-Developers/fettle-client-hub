import { supabase } from "@/integrations/supabase/client";

// For accounts that signed up with email and haven't clicked the link yet.

type AuthErrorLike = { message?: string; code?: string; status?: number } | null | undefined;

/** Supabase refuses a password sign-in until the email is verified. */
export function isEmailNotConfirmed(error: AuthErrorLike): boolean {
  if (!error) return false;
  return error.code === "email_not_confirmed" || /email not confirmed/i.test(error.message ?? "");
}

/** Supabase allows one verification email a minute per address. */
export function isEmailRateLimited(error: AuthErrorLike): boolean {
  if (!error) return false;
  return (
    error.status === 429 ||
    /rate_limit/i.test(error.code ?? "") ||
    /security purposes|rate limit/i.test(error.message ?? "")
  );
}

/**
 * Sends the sign-up verification email again. The link comes back to /, the
 * same as the first email, and ReturnToResume goes on from there.
 */
export async function resendVerificationEmail(email: string) {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: email.trim(),
    options: { emailRedirectTo: `${window.location.origin}/` },
  });
  return { error };
}
