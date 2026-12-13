// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isEmailNotConfirmed, isEmailRateLimited, resendVerificationEmail } from "./verificationEmail";

const resend = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { resend } } }));

beforeEach(() => resend.mockReset().mockResolvedValue({ data: {}, error: null }));

describe("isEmailNotConfirmed", () => {
  it("spots Supabase's unverified-email refusal by code or message", () => {
    expect(isEmailNotConfirmed({ code: "email_not_confirmed", message: "x" })).toBe(true);
    expect(isEmailNotConfirmed({ message: "Email not confirmed" })).toBe(true);
  });

  it("leaves other sign-in errors alone", () => {
    expect(isEmailNotConfirmed({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(false);
    expect(isEmailNotConfirmed(null)).toBe(false);
  });
});

describe("isEmailRateLimited", () => {
  it("spots the one-email-a-minute limit", () => {
    expect(isEmailRateLimited({ status: 429, message: "x" })).toBe(true);
    expect(isEmailRateLimited({ code: "over_email_send_rate_limit" })).toBe(true);
    expect(isEmailRateLimited({ message: "For security purposes, you can only request this after 42 seconds." })).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(isEmailRateLimited({ status: 500, message: "Error sending confirmation email" })).toBe(false);
    expect(isEmailRateLimited(undefined)).toBe(false);
  });
});

describe("resendVerificationEmail", () => {
  it("resends the sign-up email, coming back to / like the first one", async () => {
    await expect(resendVerificationEmail("  sam@example.com ")).resolves.toEqual({ error: null });
    expect(resend).toHaveBeenCalledWith({
      type: "signup",
      email: "sam@example.com",
      options: { emailRedirectTo: `${window.location.origin}/` },
    });
  });

  it("passes Supabase's error back", async () => {
    const error = { status: 429, message: "rate limited" };
    resend.mockResolvedValue({ data: {}, error });
    await expect(resendVerificationEmail("sam@example.com")).resolves.toEqual({ error });
  });
});
