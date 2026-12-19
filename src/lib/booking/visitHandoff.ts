// Carries the visit (campaign and funnel session) into the tab that the
// sign-up email's verification link opens.
//
// Attribution (./attribution.ts) and the funnel session (./funnel.ts) live in
// sessionStorage, which a new tab doesn't share. The verification link opens
// a new tab on "/", so without this the client's campaign was lost at sign-up
// and the visit split into two funnel sessions. A bundle bought after
// signing up from a fettle.ie hand-off also lost the website's session.
//
// On email sign-up the visit is saved in localStorage (2 hours, used once).
// At start-up, a new tab that lands on "/" or "/dashboard" with nothing of
// its own takes it over, before the arrival URL is read, so a URL with its
// own campaign still wins.
//
// Never throws: analytics must not block sign-up.

import { readAttribution, storeAttribution } from './attribution';
import { adoptFunnelSession, currentFunnelSession } from './funnel';

const STORAGE_KEY = 'fettle_visit_handoff';
/** Same as a remembered sign-in page (src/lib/returnTo.ts). */
export const VISIT_HANDOFF_TTL_MS = 2 * 60 * 60 * 1000;
/** Where the verification link (and a fresh sign-in) lands. */
const LANDING_PATHS = ['/', '/dashboard'];

interface SavedVisit {
  at: number;
  attribution: unknown;
  session: { id: string; fromWebsite: boolean } | null;
}

/** Saves this tab's visit for the tab the verification email will open. */
export function saveVisitForNewTab(now = Date.now()): void {
  try {
    const saved: SavedVisit = { at: now, attribution: readAttribution(), session: currentFunnelSession() };
    if (!saved.attribution && !saved.session) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // private mode etc.: the new tab starts a visit of its own, as before
  }
}

/**
 * In a new tab on "/" or "/dashboard" with no visit of its own: takes over
 * the saved visit. Call at start-up, before the capture functions.
 */
export function restoreVisitInNewTab(pathname: string = typeof location === 'undefined' ? '' : location.pathname, now = Date.now()): void {
  try {
    if (!LANDING_PATHS.includes(pathname)) return;
    // Not a new tab: it already has a visit.
    if (currentFunnelSession() || readAttribution()) return;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return;
    localStorage.removeItem(STORAGE_KEY);
    const saved = JSON.parse(raw) as Partial<SavedVisit> | null;
    if (!saved || typeof saved.at !== 'number' || now - saved.at > VISIT_HANDOFF_TTL_MS || saved.at > now + 60_000) return;
    if (saved.attribution) storeAttribution(saved.attribution);
    const session = saved.session;
    if (session && typeof session.id === 'string') adoptFunnelSession(session.id, session.fromWebsite === true, now);
  } catch {
    // ignore
  }
}
