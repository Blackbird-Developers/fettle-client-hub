// "Open the bundle list" intent, set by a plain my.fettle.ie/packages link
// (fettle.ie's booking form, therapist popup and pricing page all use one).
//
// A signed-in client goes straight to the dashboard, where PackagesPromo opens
// the bundle modal. A new client first has to register, and the verification
// link usually opens in a new tab, so the intent is kept in localStorage with
// the same 7 days as the therapy-page bundle links (src/lib/bundleFunnel.ts),
// not in sessionStorage, which a new tab doesn't share.

export const PACKAGES_INTENT_KEY = 'fettle:packages-intent';
/** Kept by older versions of the page, in sessionStorage. */
const LEGACY_SESSION_KEY = 'show-packages-modal';
export const PACKAGES_INTENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function setPackagesIntent(now = Date.now()): void {
  try {
    localStorage.setItem(PACKAGES_INTENT_KEY, JSON.stringify({ at: now }));
  } catch {
    // private mode etc.: they can still open the bundles from the dashboard
  }
}

function readSavedAt(): number | null {
  const raw = localStorage.getItem(PACKAGES_INTENT_KEY);
  if (raw === null) return null;
  const saved = JSON.parse(raw);
  return saved && typeof saved.at === 'number' ? saved.at : null;
}

function isFresh(at: number | null, now: number): boolean {
  return at !== null && now - at <= PACKAGES_INTENT_TTL_MS && at <= now + 60_000;
}

/** True when a fresh intent is waiting, without using it up (for the sign-in pages). */
export function hasPackagesIntent(now = Date.now()): boolean {
  try {
    return isFresh(readSavedAt(), now);
  } catch {
    return false;
  }
}

/** True when the bundle modal should open now; always clears the intent. */
export function getAndClearPackagesIntent(now = Date.now()): boolean {
  let fresh = false;
  try {
    fresh = isFresh(readSavedAt(), now);
  } catch {
    fresh = false;
  }
  try {
    localStorage.removeItem(PACKAGES_INTENT_KEY);
  } catch {
    /* ignore */
  }
  try {
    if (sessionStorage.getItem(LEGACY_SESSION_KEY) !== null) {
      sessionStorage.removeItem(LEGACY_SESSION_KEY);
      fresh = true;
    }
  } catch {
    /* ignore */
  }
  return fresh;
}
