// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OAUTH_SIGNUP_KEY,
  OAUTH_SIGNUP_TTL_MS,
  completePendingOAuthSignup,
  readPendingOAuthSignup,
  savePendingOAuthSignup,
  signedInWithSocial,
} from "./oauthSignup";
import { signupConsentMeta } from "./signupConsent";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

// jsdom's import.meta.url isn't a file URL, so read from the repo root.
const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261213150000_oauth_signup_consent.sql"),
  "utf8",
);

const consent = signupConsentMeta({ privacyAndTerms: true, marketing: false }, "UA");
const google = { app_metadata: { provider: "google", providers: ["google"] }, identities: [] };
const email = { app_metadata: { provider: "email", providers: ["email"] }, identities: [] };

beforeEach(() => {
  localStorage.clear();
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("pending Google sign-up", () => {
  it("keeps the ticks and a normalised referral code", () => {
    savePendingOAuthSignup(consent, " fet-abc123 ", 1000);
    expect(readPendingOAuthSignup(1000 + 5000)).toEqual({ consent, referralCode: "FET-ABC123", savedAt: 1000 });
  });

  it("stores no code when none was given", () => {
    savePendingOAuthSignup(consent, "", 1000);
    expect(readPendingOAuthSignup(1000)?.referralCode).toBeNull();
  });

  it("forgets ticks older than the time limit", () => {
    savePendingOAuthSignup(consent, null, 1000);
    expect(readPendingOAuthSignup(1000 + OAUTH_SIGNUP_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).toBeNull();
  });

  it("ignores and clears a malformed entry", () => {
    localStorage.setItem(OAUTH_SIGNUP_KEY, "{not json");
    expect(readPendingOAuthSignup()).toBeNull();
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).toBeNull();
  });
});

describe("signedInWithSocial", () => {
  it("counts an Apple account too", () => {
    expect(signedInWithSocial({ app_metadata: { provider: "apple", providers: ["apple"] } })).toBe(true);
  });

  it("spots a Google identity however it is listed", () => {
    expect(signedInWithSocial(google)).toBe(true);
    expect(signedInWithSocial({ app_metadata: { provider: "email", providers: ["email", "google"] } })).toBe(true);
    expect(
      signedInWithSocial({ app_metadata: {}, identities: [{ provider: "google" }] } as never),
    ).toBe(true);
    expect(signedInWithSocial(email)).toBe(false);
  });
});

describe("completePendingOAuthSignup", () => {
  it("sends the ticks and code for a Google user, then clears them", async () => {
    savePendingOAuthSignup(consent, "FET-ABC123");
    await completePendingOAuthSignup(google);

    expect(rpc).toHaveBeenCalledWith("record_oauth_signup", { p_consent: consent, p_referral_code: "FET-ABC123" });
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).toBeNull();
  });

  it("does nothing when nothing was kept", async () => {
    await completePendingOAuthSignup(google);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("leaves the ticks alone for a user who didn't come through Google", async () => {
    savePendingOAuthSignup(consent, null);
    await completePendingOAuthSignup(email);

    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).not.toBeNull();
  });

  it("keeps the ticks for a retry when the call fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "network" } });
    savePendingOAuthSignup(consent, null);
    await completePendingOAuthSignup(google);

    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).not.toBeNull();
  });

  it("sends once when auth events arrive together", async () => {
    savePendingOAuthSignup(consent, null);
    await Promise.all([completePendingOAuthSignup(google), completePendingOAuthSignup(google)]);
    await completePendingOAuthSignup(google);

    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe("record_oauth_signup migration", () => {
  it("acts only for the signed-in user and only signed-in users may call it", () => {
    expect(migration).toContain("v_uid UUID := auth.uid()");
    expect(migration).toContain("REVOKE EXECUTE ON FUNCTION public.record_oauth_signup(JSONB, TEXT) FROM PUBLIC, anon");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.record_oauth_signup(JSONB, TEXT) TO authenticated");
  });

  it("records every consent type the sign-up form sends", () => {
    for (const kind of ["privacy_policy", "terms_of_service", "marketing"]) expect(migration).toContain(`'${kind}'`);
    expect(migration).toContain("= 'true'::jsonb");
  });

  it("links a referral only for a new account, through link_referral", () => {
    expect(migration).toContain("v_user.created_at >= now() - interval '1 hour'");
    expect(migration).toContain("PERFORM public.link_referral(");
  });
});
