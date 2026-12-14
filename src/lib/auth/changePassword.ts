import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

// Changing the password from the Profile page.
//
// Supabase's updateUser() doesn't take the current password, so it is checked
// first by signing in with it (same account, so the client stays signed in;
// a wrong password leaves the session as it was). That fresh sign-in also
// satisfies "secure password change" if it is ever switched on for the project.

/** Same minimum as sign-up and the reset page. */
export const MIN_PASSWORD_LENGTH = 8;

export type PasswordProblem =
  | "missing_current"
  | "too_short"
  | "mismatch"
  | "same_as_current"
  | "wrong_current"
  | "weak_password"
  | "rate_limited"
  | "use_email_link"
  | "failed";

export const PASSWORD_PROBLEM_MESSAGES: Record<PasswordProblem, string> = {
  missing_current: "Enter your current password.",
  too_short: `Your new password needs at least ${MIN_PASSWORD_LENGTH} characters.`,
  mismatch: "The new passwords don't match.",
  same_as_current: "Choose a new password that's different from your current one.",
  wrong_current: "That isn't your current password. Please check it and try again.",
  weak_password: "Please choose a stronger password, for example a longer one.",
  rate_limited: "Too many attempts. Please wait a few minutes and try again.",
  use_email_link: "We couldn't change it here. Please use the email link below instead.",
  failed: "We couldn't change your password just now. Please try again.",
};

/** True when the account can sign in with an email and password. */
export function hasPasswordSignIn(user: Pick<User, "app_metadata" | "identities">): boolean {
  if (user.app_metadata?.provider === "email") return true;
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && providers.includes("email")) return true;
  return (user.identities ?? []).some((identity) => identity.provider === "email");
}

export function checkNewPassword(input: {
  current: string;
  next: string;
  confirm: string;
}): PasswordProblem | null {
  if (!input.current) return "missing_current";
  if (input.next.length < MIN_PASSWORD_LENGTH) return "too_short";
  if (input.next !== input.confirm) return "mismatch";
  if (input.next === input.current) return "same_as_current";
  return null;
}

interface AuthErrorLike {
  code?: string;
  status?: number;
  message?: string;
}

function isRateLimited(error: AuthErrorLike): boolean {
  return error.status === 429 || /rate_limit/i.test(error.code ?? "");
}

export async function changePassword(
  email: string,
  current: string,
  next: string,
): Promise<{ ok: true } | { ok: false; problem: PasswordProblem }> {
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: current });
  if (signInError) {
    const error = signInError as AuthErrorLike;
    if (isRateLimited(error)) return { ok: false, problem: "rate_limited" };
    if (error.code === "invalid_credentials" || /invalid login credentials/i.test(error.message ?? "")) {
      return { ok: false, problem: "wrong_current" };
    }
    return { ok: false, problem: "failed" };
  }

  const { error: updateError } = await supabase.auth.updateUser({ password: next });
  if (updateError) {
    const error = updateError as AuthErrorLike;
    if (isRateLimited(error)) return { ok: false, problem: "rate_limited" };
    if (error.code === "same_password") return { ok: false, problem: "same_as_current" };
    if (error.code === "weak_password") return { ok: false, problem: "weak_password" };
    if (error.code === "reauthentication_needed" || error.code === "insufficient_aal") {
      return { ok: false, problem: "use_email_link" };
    }
    return { ok: false, problem: "failed" };
  }

  return { ok: true };
}

/** The same email the "Forgotten your password?" page sends. */
export async function sendPasswordLink(email: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("send-password-reset", {
      body: { email, redirectTo: `${window.location.origin}/reset-password` },
    });
    return !error && !data?.error && data?.success !== false;
  } catch {
    return false;
  }
}
