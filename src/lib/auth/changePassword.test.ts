// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  changePassword,
  checkNewPassword,
  hasPasswordSignIn,
  sendPasswordLink,
} from "./changePassword";

const h = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { signInWithPassword: h.signInWithPassword, updateUser: h.updateUser },
    functions: { invoke: h.invoke },
  },
}));

beforeEach(() => {
  h.signInWithPassword.mockReset().mockResolvedValue({ data: {}, error: null });
  h.updateUser.mockReset().mockResolvedValue({ data: {}, error: null });
  h.invoke.mockReset().mockResolvedValue({ data: { success: true }, error: null });
});

describe("hasPasswordSignIn", () => {
  it("is true for an email account, also with Google linked", () => {
    expect(hasPasswordSignIn({ app_metadata: { provider: "email", providers: ["email"] } })).toBe(true);
    expect(hasPasswordSignIn({ app_metadata: { provider: "google", providers: ["google", "email"] } })).toBe(true);
    expect(
      hasPasswordSignIn({
        app_metadata: {},
        identities: [{ provider: "email" } as never],
      }),
    ).toBe(true);
  });

  it("is false for a Google-only account", () => {
    expect(hasPasswordSignIn({ app_metadata: { provider: "google", providers: ["google"] } })).toBe(false);
  });
});

describe("checkNewPassword", () => {
  const ok = { current: "old-password", next: "new-password", confirm: "new-password" };

  it("passes a valid change", () => {
    expect(checkNewPassword(ok)).toBeNull();
  });

  it("asks for the current password first", () => {
    expect(checkNewPassword({ ...ok, current: "" })).toBe("missing_current");
  });

  it("needs at least 8 characters, like sign-up", () => {
    expect(checkNewPassword({ ...ok, next: "short12", confirm: "short12" })).toBe("too_short");
  });

  it("needs the two new passwords to match", () => {
    expect(checkNewPassword({ ...ok, confirm: "new-passwort" })).toBe("mismatch");
  });

  it("needs a password different from the current one", () => {
    expect(checkNewPassword({ current: "same-password", next: "same-password", confirm: "same-password" })).toBe(
      "same_as_current",
    );
  });
});

describe("changePassword", () => {
  it("checks the current password, then sets the new one", async () => {
    await expect(changePassword("sam@example.test", "old-password", "new-password")).resolves.toEqual({ ok: true });

    expect(h.signInWithPassword).toHaveBeenCalledWith({ email: "sam@example.test", password: "old-password" });
    expect(h.updateUser).toHaveBeenCalledWith({ password: "new-password" });
    expect(h.signInWithPassword.mock.invocationCallOrder[0]).toBeLessThan(h.updateUser.mock.invocationCallOrder[0]);
  });

  it("stops at a wrong current password", async () => {
    h.signInWithPassword.mockResolvedValue({
      data: {},
      error: { code: "invalid_credentials", status: 400, message: "Invalid login credentials" },
    });

    await expect(changePassword("sam@example.test", "wrong", "new-password")).resolves.toEqual({
      ok: false,
      problem: "wrong_current",
    });
    expect(h.updateUser).not.toHaveBeenCalled();
  });

  it("reports too many attempts", async () => {
    h.signInWithPassword.mockResolvedValue({
      data: {},
      error: { code: "over_request_rate_limit", status: 429, message: "Too many requests" },
    });

    await expect(changePassword("sam@example.test", "old", "new-password")).resolves.toEqual({
      ok: false,
      problem: "rate_limited",
    });
  });

  it.each([
    ["same_password", "same_as_current"],
    ["weak_password", "weak_password"],
    ["reauthentication_needed", "use_email_link"],
    ["insufficient_aal", "use_email_link"],
    ["unexpected_failure", "failed"],
  ])("maps the update error %s to %s", async (code, problem) => {
    h.updateUser.mockResolvedValue({ data: {}, error: { code, status: 422, message: "nope" } });

    await expect(changePassword("sam@example.test", "old-password", "new-password")).resolves.toEqual({
      ok: false,
      problem,
    });
  });
});

describe("sendPasswordLink", () => {
  it("sends the forgotten-password email back to the reset page", async () => {
    await expect(sendPasswordLink("sam@example.test")).resolves.toBe(true);

    expect(h.invoke).toHaveBeenCalledWith("send-password-reset", {
      body: { email: "sam@example.test", redirectTo: `${window.location.origin}/reset-password` },
    });
  });

  it("reports a failure from the function or the network", async () => {
    h.invoke.mockResolvedValueOnce({ data: { success: false, error: "no_account" }, error: null });
    await expect(sendPasswordLink("sam@example.test")).resolves.toBe(false);

    h.invoke.mockResolvedValueOnce({ data: null, error: new Error("500") });
    await expect(sendPasswordLink("sam@example.test")).resolves.toBe(false);

    h.invoke.mockRejectedValueOnce(new Error("offline"));
    await expect(sendPasswordLink("sam@example.test")).resolves.toBe(false);
  });
});
