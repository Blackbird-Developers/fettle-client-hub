import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { USER_AGENT_MAX, signupConsentMeta } from "./signupConsent";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261213120000_signup_consent.sql", import.meta.url),
  "utf8",
);

describe("signupConsentMeta", () => {
  it("records privacy and terms from the one tick, and marketing when ticked", () => {
    expect(signupConsentMeta({ privacyAndTerms: true, marketing: true }, "UA")).toEqual({
      privacy_policy: true,
      terms_of_service: true,
      marketing: true,
      user_agent: "UA",
    });
  });

  it("sends false for boxes left unticked", () => {
    expect(signupConsentMeta({ privacyAndTerms: true, marketing: false }, "UA")).toMatchObject({
      privacy_policy: true,
      terms_of_service: true,
      marketing: false,
    });
    expect(signupConsentMeta({ privacyAndTerms: false, marketing: false }, "UA")).toMatchObject({
      privacy_policy: false,
      terms_of_service: false,
    });
  });

  it("caps a long user agent", () => {
    expect(signupConsentMeta({ privacyAndTerms: true, marketing: false }, "x".repeat(900)).user_agent).toHaveLength(
      USER_AGENT_MAX,
    );
  });
});

describe("sign-up consent migration", () => {
  it("records every consent type the form sends", () => {
    const sent = Object.keys(signupConsentMeta({ privacyAndTerms: true, marketing: true }, "")).filter(
      (key) => key !== "user_agent",
    );
    for (const kind of sent) expect(migration).toContain(`'${kind}'`);
    expect(migration).toContain("NEW.raw_user_meta_data -> 'consent'");
    expect(migration).toContain(`left(v_consent ->> 'user_agent', ${USER_AGENT_MAX})`);
  });

  it("keeps the profile and referral steps of handle_new_user", () => {
    expect(migration).toContain("INSERT INTO public.profiles");
    expect(migration).toContain("PERFORM public.ensure_referral_code(NEW.id)");
    expect(migration).toContain("PERFORM public.link_referral(");
  });

  it("only counts a JSON true, and never blocks the sign-up", () => {
    expect(migration).toContain("= 'true'::jsonb");
    expect(migration).toContain("EXCEPTION WHEN OTHERS THEN");
  });
});
