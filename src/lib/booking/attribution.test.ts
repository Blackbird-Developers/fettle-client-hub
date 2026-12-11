// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { captureAttributionFromUrl, clearAttributionForTests, readAttribution } from './attribution';

const OWN = 'my.fettle.ie';

beforeEach(() => {
  sessionStorage.clear();
  clearAttributionForTests();
});

describe('captureAttributionFromUrl', () => {
  it('keeps the arrival campaign for the visit', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=google&utm_medium=cpc&gclid=Cj0abc', 'https://www.google.com/', OWN);
    expect(readAttribution()).toMatchObject({
      landing_page: '/book',
      referrer_host: 'google.com',
      utm_source: 'google',
      utm_medium: 'cpc',
      click_id_type: 'gclid',
      click_id: 'Cj0abc',
    });
  });

  it('is not overwritten by a later arrival without a campaign', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    captureAttributionFromUrl('https://my.fettle.ie/dashboard', 'https://accounts.google.com/', OWN);
    expect(readAttribution()).toMatchObject({ utm_source: 'meta', landing_page: '/book' });
  });

  it('is replaced by a later arrival with a campaign (latest touch)', () => {
    captureAttributionFromUrl('https://my.fettle.ie/book?utm_source=meta', '', OWN);
    captureAttributionFromUrl('https://my.fettle.ie/packages?utm_source=klaviyo&utm_medium=email', '', OWN);
    expect(readAttribution()).toMatchObject({ utm_source: 'klaviyo', utm_medium: 'email', landing_page: '/packages' });
  });

  it('records a direct or referral arrival with no tags', () => {
    captureAttributionFromUrl('https://my.fettle.ie/packages?bundle=6', 'https://fettle.ie/pricing/', OWN);
    expect(readAttribution()).toMatchObject({ landing_page: '/packages', referrer_host: 'fettle.ie', utm_source: null });
  });

  it('reads nothing before capture', () => {
    expect(readAttribution()).toBeNull();
  });
});
