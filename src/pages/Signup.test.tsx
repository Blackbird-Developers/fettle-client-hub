// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Signup from "./Signup";
import { OAUTH_SIGNUP_KEY } from "@/lib/oauthSignup";

const signUp = vi.hoisted(() => vi.fn());
const signInWithGoogle = vi.hoisted(() => vi.fn());
const signInWithApple = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
const resend = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ signUp, signInWithGoogle, signInWithApple, user: null }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, auth: { resend } } }));

async function fillAndSubmit({ marketing }: { marketing: boolean }) {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/signup?ref=fet-abc123"]}>
      <Signup />
    </MemoryRouter>
  );
  await user.type(screen.getByLabelText("First Name"), "Sarah");
  await user.type(screen.getByLabelText("Last Name"), "Test");
  await user.type(screen.getByLabelText("Email"), "sarah.test@example.com");
  await user.type(screen.getByLabelText("Password"), "a-long-password");
  await user.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
  if (marketing) await user.click(screen.getByRole("checkbox", { name: /Send me updates/ }));
  await user.click(screen.getByRole("button", { name: /Create account/ }));
}

beforeEach(() => {
  signUp.mockReset().mockResolvedValue({ error: null });
  signInWithGoogle.mockReset().mockResolvedValue({ error: null });
  signInWithApple.mockReset().mockResolvedValue({ error: null });
  from.mockReset();
  resend.mockReset().mockResolvedValue({ data: {}, error: null });
  localStorage.clear();
});

function renderSignup(url = "/signup?ref=fet-abc123") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Signup />
    </MemoryRouter>
  );
}

describe("Signup consent", () => {
  it("sends the ticked consent with the sign-up, for the trigger to record", async () => {
    await fillAndSubmit({ marketing: true });

    expect(signUp).toHaveBeenCalledTimes(1);
    const [email, , first, last, code, consent] = signUp.mock.calls[0];
    expect([email, first, last, code]).toEqual(["sarah.test@example.com", "Sarah", "Test", "FET-ABC123"]);
    expect(consent).toMatchObject({ privacy_policy: true, terms_of_service: true, marketing: true });
    expect(typeof consent.user_agent).toBe("string");
    expect(await screen.findByText("Check your email")).toBeInTheDocument();
  });

  it("sends marketing as false when that box is left unticked", async () => {
    await fillAndSubmit({ marketing: false });

    expect(signUp.mock.calls[0][5]).toMatchObject({ privacy_policy: true, terms_of_service: true, marketing: false });
  });

  it("doesn't try to write user_consent from the browser (no session before verification)", async () => {
    await fillAndSubmit({ marketing: true });

    expect(from).not.toHaveBeenCalled();
  });
});

describe("Signup with Google", () => {
  const googleButton = () => screen.getByRole("button", { name: /Continue with Google/ });

  it("goes to Google without needing a tick, keeping the referral code", async () => {
    const user = userEvent.setup();
    renderSignup();

    expect(googleButton()).toBeEnabled();
    await user.click(googleButton());

    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(localStorage.getItem(OAUTH_SIGNUP_KEY) ?? "null");
    expect(saved.referralCode).toBe("FET-ABC123");
    expect(saved.consent).toMatchObject({ privacy_policy: false, terms_of_service: false, marketing: false });
  });

  it("keeps whichever boxes were ticked for after Google", async () => {
    const user = userEvent.setup();
    renderSignup("/signup");
    await user.click(screen.getByRole("checkbox", { name: /I agree to the/ }));
    await user.click(screen.getByRole("checkbox", { name: /Send me updates/ }));
    await user.click(googleButton());

    const saved = JSON.parse(localStorage.getItem(OAUTH_SIGNUP_KEY) ?? "null");
    expect(saved.referralCode).toBeNull();
    expect(saved.consent).toMatchObject({ privacy_policy: true, terms_of_service: true, marketing: true });
    expect(typeof saved.savedAt).toBe("number");
  });

  it("keeps nothing when there is nothing to record", async () => {
    const user = userEvent.setup();
    localStorage.setItem(OAUTH_SIGNUP_KEY, "stale");
    renderSignup("/signup");
    await user.click(googleButton());

    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).toBeNull();
  });

  it("drops the kept details when Google sign-in fails to start", async () => {
    signInWithGoogle.mockResolvedValue({ error: new Error("popup blocked") });
    const user = userEvent.setup();
    renderSignup();
    await user.click(googleButton());

    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(OAUTH_SIGNUP_KEY)).toBeNull();
  });
});

describe("Signup with Apple", () => {
  const appleButton = () => screen.getByRole("button", { name: /Continue with Apple/ });

  it("sits with Google above the email form", () => {
    renderSignup("/signup");
    const googleButton = screen.getByRole("button", { name: /Continue with Google/ });
    expect(googleButton.compareDocumentPosition(appleButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(appleButton().compareDocumentPosition(screen.getByLabelText("Email")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Or sign up with email")).toBeInTheDocument();
  });

  it("goes to Apple keeping the referral code, as Google does", async () => {
    const user = userEvent.setup();
    renderSignup();
    expect(screen.getByText(/Your referral code is kept with Google or Apple too/)).toBeInTheDocument();
    await user.click(appleButton());

    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect(signInWithGoogle).not.toHaveBeenCalled();
    const saved = JSON.parse(localStorage.getItem(OAUTH_SIGNUP_KEY) ?? "null");
    expect(saved.referralCode).toBe("FET-ABC123");
  });
});

describe("Signup 'Check your email' screen", () => {
  it("can send the verification email again", async () => {
    await fillAndSubmit({ marketing: false });
    await userEvent.click(await screen.findByRole("button", { name: /Send the email again/ }));

    expect(resend).toHaveBeenCalledWith(expect.objectContaining({ type: "signup", email: "sarah.test@example.com" }));
    expect(await screen.findByText(/Sent to sarah.test@example.com/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use a different email" })).toBeInTheDocument();
  });
});
