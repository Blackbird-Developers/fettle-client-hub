// Which way this browser last signed in (Google, Apple or email and password), so the
// login page can mark that button "Last used". Kept on this device only and
// left in place on sign-out, which is when the login page needs it.
//
// The method comes from the session's access token: Supabase lists how the
// session was verified in its `amr` claim (the same claim
// supabase.auth.mfa.getAuthenticatorAssuranceLevel() reads). Reading the token
// directly keeps this synchronous, so it is safe inside onAuthStateChange.
//
// `amr` says "oauth" for both Google and Apple, so the social button clicked
// on this device (rememberOAuthProvider) tells them apart, checked against
// the providers the account has.

export type OAuthProvider = "google" | "apple";
export type SignInMethod = OAuthProvider | "email";

export const PROVIDER_NAMES: Record<OAuthProvider, string> = { google: "Google", apple: "Apple" };

export const LAST_SIGN_IN_KEY = "fettle:last-sign-in-method";
export const LAST_OAUTH_PROVIDER_KEY = "fettle:last-oauth-provider";

// Email links (sign-up verification, password reset) count as email.
const METHOD_BY_AMR: Record<string, SignInMethod | "oauth"> = {
  oauth: "oauth",
  password: "email",
  otp: "email",
  magiclink: "email",
};

const isOAuthProvider = (value: unknown): value is OAuthProvider => value === "google" || value === "apple";
const isSignInMethod = (value: unknown): value is SignInMethod => isOAuthProvider(value) || value === "email";

/** Called as someone leaves for Google or Apple, so the session can be told apart when they're back. */
export function rememberOAuthProvider(provider: OAuthProvider): void {
  try {
    localStorage.setItem(LAST_OAUTH_PROVIDER_KEY, provider);
  } catch {
    // Storage blocked: Google is assumed.
  }
}

function clickedOAuthProvider(): OAuthProvider | null {
  try {
    const value = localStorage.getItem(LAST_OAUTH_PROVIDER_KEY);
    return isOAuthProvider(value) ? value : null;
  } catch {
    return null;
  }
}

/** Which social account an OAuth session came from. Google when it can't tell. */
function oauthProviderOf(payload: Record<string, unknown>): OAuthProvider {
  const meta = payload.app_metadata as { providers?: unknown } | undefined;
  const providers = Array.isArray(meta?.providers) ? meta.providers.filter(isOAuthProvider) : [];
  const clicked = clickedOAuthProvider();
  if (clicked && (providers.length === 0 || providers.includes(clicked))) return clicked;
  if (providers.length === 1) return providers[0];
  return "google";
}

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
  const payload = decodePayload(accessToken);
  const amr = payload?.amr;
  if (!payload || !Array.isArray(amr)) return null;

  // The most recent first-factor method wins.
  let best: SignInMethod | "oauth" | null = null;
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
  return best === "oauth" ? oauthProviderOf(payload) : best;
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
    return isSignInMethod(value) ? value : null;
  } catch {
    return null;
  }
}
