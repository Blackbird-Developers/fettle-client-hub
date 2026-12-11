// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  RETURN_TO_TTL_MS,
  hasRememberedReturnTo,
  loginPathFor,
  rememberReturnTo,
  safeReturnTo,
  takeRememberedReturnTo,
  withReturnTo,
} from './returnTo';

beforeEach(() => localStorage.clear());

describe('safeReturnTo', () => {
  it('keeps a same-site path with its query', () => {
    expect(safeReturnTo('/book?therapist=12&service=couples&utm_source=google')).toBe(
      '/book?therapist=12&service=couples&utm_source=google'
    );
  });

  it('refuses other sites and tricks', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', 'book', '', null, undefined, '/'.padEnd(2001, 'a')]) {
      expect(safeReturnTo(bad)).toBeNull();
    }
  });

  it('refuses the sign-in pages themselves', () => {
    expect(safeReturnTo('/login?returnTo=%2Fbook')).toBeNull();
    expect(safeReturnTo('/signup')).toBeNull();
    expect(safeReturnTo('/reset-password#token')).toBeNull();
  });
});

describe('loginPathFor', () => {
  it('carries the page and its query through login', () => {
    expect(loginPathFor('/book?therapist=12&fs=fs_abc12345')).toBe(
      '/login?returnTo=%2Fbook%3Ftherapist%3D12%26fs%3Dfs_abc12345'
    );
  });

  it('leaves the plain dashboard out', () => {
    expect(loginPathFor('/dashboard')).toBe('/login');
    expect(loginPathFor('/login')).toBe('/login');
  });
});

describe('withReturnTo', () => {
  it('adds returnTo only when there is one', () => {
    expect(withReturnTo('/signup', '/book?t=1')).toBe('/signup?returnTo=%2Fbook%3Ft%3D1');
    expect(withReturnTo('/signup', null)).toBe('/signup');
  });
});

describe('remembered page (Google and the sign-up email)', () => {
  it('is returned once, then cleared', () => {
    rememberReturnTo('/book?therapist=12', 1_000);
    expect(hasRememberedReturnTo()).toBe(true);
    expect(takeRememberedReturnTo(2_000)).toBe('/book?therapist=12');
    expect(hasRememberedReturnTo()).toBe(false);
    expect(takeRememberedReturnTo(3_000)).toBeNull();
  });

  it('expires', () => {
    rememberReturnTo('/book', 1_000);
    expect(takeRememberedReturnTo(1_000 + RETURN_TO_TTL_MS + 1)).toBeNull();
    expect(hasRememberedReturnTo()).toBe(false);
  });

  it('is cleared by a sign-in with nowhere to return to', () => {
    rememberReturnTo('/book', 1_000);
    rememberReturnTo(null, 2_000);
    expect(hasRememberedReturnTo()).toBe(false);
  });

  it('never returns a stored unsafe path', () => {
    localStorage.setItem('fettle_return_to', JSON.stringify({ path: '//evil.com', at: 1_000 }));
    expect(takeRememberedReturnTo(2_000)).toBeNull();
    localStorage.setItem('fettle_return_to', 'not json');
    expect(takeRememberedReturnTo(2_000)).toBeNull();
  });
});
