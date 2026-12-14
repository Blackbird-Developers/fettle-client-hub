// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  LAST_SIGN_IN_KEY,
  getLastSignInMethod,
  rememberOAuthProvider,
  rememberSignInMethod,
  signInMethodFromToken,
} from "./lastSignInMethod";

// A token shaped like Supabase's (header.payload.signature); only the payload is read.
function token(payload: unknown) {
  const b64url = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64url({ alg: "HS256" })}.${b64url(payload)}.signature`;
}

beforeEach(() => localStorage.clear());

describe("signInMethodFromToken", () => {
  it("reads Google from an OAuth session", () => {
    expect(signInMethodFromToken(token({ amr: [{ method: "oauth", timestamp: 1 }] }))).toBe("google");
  });

  it("reads email from a password or email-link session", () => {
    expect(signInMethodFromToken(token({ amr: [{ method: "password", timestamp: 1 }] }))).toBe("email");
    expect(signInMethodFromToken(token({ amr: [{ method: "otp", timestamp: 1 }] }))).toBe("email");
    expect(signInMethodFromToken(token({ amr: ["magiclink"] }))).toBe("email");
  });

  it("takes the most recent first-factor method and skips the rest", () => {
    const amr = [
      { method: "oauth", timestamp: 100 },
      { method: "password", timestamp: 200 },
      { method: "totp", timestamp: 300 },
    ];
    expect(signInMethodFromToken(token({ amr }))).toBe("email");
  });

  it("copes with names that need UTF-8 decoding", () => {
    expect(signInMethodFromToken(token({ name: "Síle Ó Briain", amr: [{ method: "oauth", timestamp: 1 }] }))).toBe(
      "google",
    );
  });

  it("returns null when it can't tell", () => {
    expect(signInMethodFromToken(undefined)).toBeNull();
    expect(signInMethodFromToken("not-a-token")).toBeNull();
    expect(signInMethodFromToken("a.%%%.c")).toBeNull();
    expect(signInMethodFromToken(token({ sub: "x" }))).toBeNull();
    expect(signInMethodFromToken(token({ amr: [{ method: "anonymous", timestamp: 1 }] }))).toBeNull();
  });
});

describe("remembering the method", () => {
  it("keeps the last method and reads it back", () => {
    rememberSignInMethod("google");
    expect(getLastSignInMethod()).toBe("google");
    rememberSignInMethod("email");
    expect(getLastSignInMethod()).toBe("email");
  });

  it("ignores an unknown method", () => {
    rememberSignInMethod("google");
    rememberSignInMethod(null);
    expect(getLastSignInMethod()).toBe("google");
  });

  it("ignores a stored value it doesn't know", () => {
    localStorage.setItem(LAST_SIGN_IN_KEY, "facebook");
    expect(getLastSignInMethod()).toBeNull();
  });
});

describe("telling Apple from Google", () => {
  const oauth = (providers?: string[]) =>
    token({ amr: [{ method: "oauth", timestamp: 1 }], ...(providers ? { app_metadata: { providers } } : {}) });

  it("uses the button clicked on this device", () => {
    rememberOAuthProvider("apple");
    expect(signInMethodFromToken(oauth(["apple"]))).toBe("apple");
    expect(signInMethodFromToken(oauth())).toBe("apple");
    rememberOAuthProvider("google");
    expect(signInMethodFromToken(oauth(["google", "apple"]))).toBe("google");
  });

  it("goes by the account when the click doesn't match it", () => {
    rememberOAuthProvider("google");
    expect(signInMethodFromToken(oauth(["email", "apple"]))).toBe("apple");
  });

  it("goes by the account's only social provider when nothing was clicked here", () => {
    expect(signInMethodFromToken(oauth(["apple"]))).toBe("apple");
    expect(signInMethodFromToken(oauth(["google"]))).toBe("google");
  });

  it("assumes Google when it can't tell", () => {
    expect(signInMethodFromToken(oauth(["google", "apple"]))).toBe("google");
    expect(signInMethodFromToken(oauth())).toBe("google");
  });

  it("reads back Apple as the last method", () => {
    rememberSignInMethod("apple");
    expect(getLastSignInMethod()).toBe("apple");
  });
});
