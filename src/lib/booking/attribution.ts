// Where this visit came from (campaign tags, ad click id, referring site,
// landing page), read once from the arrival URL and kept in sessionStorage
// for the visit. Before this, the funnel read utm tags from the current URL
// when it sent each batch, so they were lost as soon as the page changed.
//
// Latest touch within the visit: a later arrival that carries a campaign
// (utm tag or click id) replaces the stored one; an arrival without one
// keeps it. The rules and the field checks are in
// supabase/functions/_shared/attribution.ts, shared with the edge functions.
//
// Never throws: analytics must not block booking.

import {
  type Attribution,
  attributionFromUrl,
  cleanAttribution,
} from '../../../supabase/functions/_shared/attribution.ts';

export type { Attribution };

const STORAGE_KEY = 'fettle_attribution';

/** The stored attribution for this visit, or null before capture. */
export function readAttribution(): Attribution | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? cleanAttribution(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/**
 * Reads the arrival URL. Call once at start-up, before routing can drop the
 * query string (e.g. a redirect to /login).
 */
export function captureAttributionFromUrl(
  href: string = typeof location === 'undefined' ? '' : location.href,
  referrer: string = typeof document === 'undefined' ? '' : document.referrer,
  ownHost: string = typeof location === 'undefined' ? '' : location.host
): void {
  try {
    const { hasCampaign, ...found } = attributionFromUrl(href, referrer, ownHost);
    if (!hasCampaign && readAttribution()) return;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(found));
  } catch {
    // private mode etc.: events just carry no attribution
  }
}

/** True when this visit has a campaign (a utm tag or an ad click id). */
export function hasCampaign(a: Attribution | null): boolean {
  return !!a && (!!a.click_id || !!a.utm_source || !!a.utm_medium || !!a.utm_campaign || !!a.utm_term || !!a.utm_content);
}

/**
 * Reads a link's campaign only when the visit has none yet, so the original
 * referrer and landing page are kept when there is one (used on the way back
 * from sign-in, see ReturnToResume).
 */
export function fillMissingAttributionFromUrl(href: string): void {
  if (hasCampaign(readAttribution())) return;
  captureAttributionFromUrl(href);
}

/** Stores attribution carried over from another tab (./visitHandoff.ts). */
export function storeAttribution(attribution: unknown): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(cleanAttribution(attribution)));
  } catch {
    // ignore
  }
}

/** Test helper. */
export function clearAttributionForTests(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
