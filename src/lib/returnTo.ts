// Where to send someone after they sign in.
//
// A logged-out visitor who opens a protected page (e.g. a fettle.ie link to
// /book?therapist=…&service=…) is sent to /login?returnTo=<that page>, and
// back there once signed in, so the therapist, service and campaign in the
// link aren't lost.
//
// Password sign-in navigates straight to returnTo. Google sign-in and the
// sign-up email link leave the site and come back to fixed addresses
// (/dashboard and /), which must stay on Supabase's redirect allowlist, so
// for those the page is remembered in localStorage instead and
// ReturnToResume picks it up on the way back.

const STORAGE_KEY = 'fettle_return_to';
/** How long a remembered page is still used (the sign-up email may take a while). */
export const RETURN_TO_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_LENGTH = 2000;
/** Pages that would loop back into sign-in. */
const NEVER_RETURN_TO = ['/login', '/signup', '/forgot-password', '/reset-password'];

/** A same-site path to return to, or null when missing or unsafe. */
export function safeReturnTo(raw: string | null | undefined): string | null {
  const t = raw?.trim();
  if (!t || t.length > MAX_LENGTH) return null;
  // Relative paths only: no protocol-relative (//evil.com) or backslash tricks.
  if (!t.startsWith('/') || t.startsWith('//') || t.includes('\\')) return null;
  const path = t.split(/[?#]/)[0];
  if (NEVER_RETURN_TO.includes(path)) return null;
  return t;
}

/** The login address for a protected page; the plain /dashboard needs no returnTo. */
export function loginPathFor(pathAndSearch: string): string {
  const target = safeReturnTo(pathAndSearch);
  if (!target || target === '/dashboard') return '/login';
  return `/login?returnTo=${encodeURIComponent(target)}`;
}

/** `path` with returnTo added, for links between /login and /signup. */
export function withReturnTo(path: string, returnTo: string | null): string {
  return returnTo ? `${path}?returnTo=${encodeURIComponent(returnTo)}` : path;
}

/** Remembers the page before leaving for Google or the sign-up email. */
export function rememberReturnTo(returnTo: string | null, now = Date.now()): void {
  try {
    const target = safeReturnTo(returnTo);
    if (target) localStorage.setItem(STORAGE_KEY, JSON.stringify({ path: target, at: now }));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // private mode etc.: they land on the dashboard as before
  }
}

/** The remembered page if it is still fresh; always clears it. */
export function takeRememberedReturnTo(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    localStorage.removeItem(STORAGE_KEY);
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.at !== 'number' || now - saved.at > RETURN_TO_TTL_MS || saved.at > now + 60_000) return null;
    return safeReturnTo(typeof saved.path === 'string' ? saved.path : null);
  } catch {
    return null;
  }
}

/** True when a remembered page is waiting (without clearing it). */
export function hasRememberedReturnTo(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}
