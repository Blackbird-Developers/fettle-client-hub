// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  captureAttributionFromUrl,
  clearAttributionForTests,
  fillMissingAttributionFromUrl,
  readAttribution,
} from './attribution';
import { captureFunnelSessionFromUrl, currentFunnelSession, funnelSessionId, resetFunnelForTests } from './funnel';
import { VISIT_HANDOFF_TTL_MS, restoreVisitInNewTab, saveVisitForNewTab } from './visitHandoff';

const OWN = 'my.fettle.ie';

/** What a new tab looks like: its own sessionStorage is empty, localStorage is shared. */
function openNewTab(): void {
  sessionStorage.clear();
  clearAttributionForTests();
  resetFunnelForTests();
}

beforeEach(() => {
  localStorage.clear();
  openNewTab();
});

describe('email sign-up in a new tab', () => {
  it('keeps the campaign and the funnel session', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=google&utm_medium=cpc&gclid=Cj0abc', 'https://www.google.com/', OWN);
    const session = funnelSessionId(1_000);
    saveVisitForNewTab(1_000);

    openNewTab();
    restoreVisitInNewTab('/', 2_000);
    // main.tsx then reads the arrival URL: the verification link has no campaign.
    captureAttributionFromUrl('https://my.fettle.ie/', '', OWN);

    expect(readAttribution()).toMatchObject({
      utm_source: 'google',
      utm_medium: 'cpc',
      click_id_type: 'gclid',
      click_id: 'Cj0abc',
      landing_page: '/book',
      referrer_host: 'google.com',
    });
    expect(funnelSessionId(3_000)).toBe(session);
  });

  it("keeps the website's bundle hand-off session", () => {
    captureFunnelSessionFromUrl('?fs=fs_website123456', 1_000);
    saveVisitForNewTab(1_000);
    openNewTab();
    restoreVisitInNewTab('/', 2_000);
    expect(currentFunnelSession()).toEqual({ id: 'fs_website123456', fromWebsite: true });
  });

  it('is used once', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    saveVisitForNewTab(1_000);
    openNewTab();
    restoreVisitInNewTab('/', 2_000);
    openNewTab();
    restoreVisitInNewTab('/', 3_000);
    expect(readAttribution()).toBeNull();
  });

  it('expires', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    saveVisitForNewTab(1_000);
    openNewTab();
    restoreVisitInNewTab('/', 1_000 + VISIT_HANDOFF_TTL_MS + 1);
    expect(readAttribution()).toBeNull();
  });

  it('is left alone by a tab that has a visit of its own, or opens another page', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    saveVisitForNewTab(1_000);
    openNewTab();
    restoreVisitInNewTab('/sessions', 2_000);
    expect(readAttribution()).toBeNull();

    captureAttributionFromUrl('https://my.fettle.ie/packages?utm_source=klaviyo', '', OWN);
    restoreVisitInNewTab('/', 2_000);
    expect(readAttribution()?.utm_source).toBe('klaviyo');
  });

  it('lets a new campaign in the arrival URL win', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    saveVisitForNewTab(1_000);
    openNewTab();
    restoreVisitInNewTab('/', 2_000);
    captureAttributionFromUrl('https://my.fettle.ie/?utm_source=klaviyo&utm_medium=email', '', OWN);
    expect(readAttribution()?.utm_source).toBe('klaviyo');
  });

  it('saves nothing when the visit has nothing', () => {
    saveVisitForNewTab(1_000);
    expect(localStorage.getItem('fettle_visit_handoff')).toBeNull();
  });
});

describe('fillMissingAttributionFromUrl (back from sign-in)', () => {
  it("fills in the remembered link's campaign when the visit has none", () => {
    captureAttributionFromUrl('https://my.fettle.ie/', '', OWN);
    fillMissingAttributionFromUrl('https://my.fettle.ie/book?utm_source=google&gclid=Cj0abc');
    expect(readAttribution()).toMatchObject({ utm_source: 'google', click_id: 'Cj0abc', landing_page: '/book' });
  });

  it('keeps the original referrer and landing page when the visit has a campaign (Google sign-in, same tab)', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=google', 'https://www.google.com/', OWN);
    fillMissingAttributionFromUrl('https://my.fettle.ie/book?utm_source=google');
    expect(readAttribution()).toMatchObject({ utm_source: 'google', referrer_host: 'google.com' });
  });
});
