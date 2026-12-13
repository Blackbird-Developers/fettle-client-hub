// Which way this browser last signed in (Google or email and password), so the
// login page can mark that button "Last used". Kept on this device only and
// left in place on sign-out, which is when the login page needs it.
//
// The method comes from the session's access token: Supabase lists how the
// session was verified in its `amr` claim (the same claim
// supabase.auth.mfa.getAuthenticatorAssuranceLevel() reads). Reading the token
// directly keeps this synchronous, so it is safe inside onAuthStateChange.

export type SignInMethod = "google" | "email";

export const LAST_SIGN_IN_KEY = "fettle:last-sign-in-method";

// Google is the only OAuth provider the hub offers. Email links (sign-up
// verification, password reset) count as email.
const METHOD_BY_AMR: Record<string, SignInMethod> = {
  oauth: "google",
  password: "email",
  otp: "email",
  magiclink: "email",
};

function decodePayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = decodeURIComponent(
      Array.from(atob(padded), (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
    );
    const payload = JSON.parse(json);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

/** The sign-in method behind a session's access token, or null if it can't tell. */
export function signInMethodFromToken(accessToken: string | null | undefined): SignInMethod | null {
  if (!accessToken) return null;
  const amr = decodePayload(accessToken)?.amr;
  if (!Array.isArray(amr)) return null;

  // The most recent first-factor method wins.
  let best: SignInMethod | null = null;
  let bestAt = -Infinity;
  for (const [index, entry] of amr.entries()) {
    const name = typeof entry === "string" ? entry : (entry as { method?: unknown } | null)?.method;
    const method = typeof name === "string" ? METHOD_BY_AMR[name] : undefined;
    if (!method) continue;
    const stamp = entry && typeof entry === "object" ? Number((entry as { timestamp?: unknown }).timestamp) : NaN;
    const at = Number.isFinite(stamp) ? stamp : index;
    if (at >= bestAt) {
      best = method;
      bestAt = at;
    }
  }
  return best;
}

export function rememberSignInMethod(method: SignInMethod | null): void {
  if (!method) return;
  try {
    localStorage.setItem(LAST_SIGN_IN_KEY, method);
  } catch {
    // Storage blocked: the badge just won't show.
  }
}

export function getLastSignInMethod(): SignInMethod | null {
  try {
    const value = localStorage.getItem(LAST_SIGN_IN_KEY);
    return value === "google" || value === "email" ? value : null;
  } catch {
    return null;
  }
}
