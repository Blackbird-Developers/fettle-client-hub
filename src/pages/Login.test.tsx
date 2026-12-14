// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Login from "./Login";
import { LAST_SIGN_IN_KEY } from "@/lib/lastSignInMethod";
import { setPackagesIntent } from "@/lib/packagesIntent";

const auth = vi.hoisted(() => ({ signIn: vi.fn(), signInWithGoogle: vi.fn(), signInWithApple: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
const resend = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ ...auth, user: null }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { resend } } }));

function renderLogin(path = "/login") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Login />
    </MemoryRouter>
  );
}

const googleButton = () => screen.getByRole("button", { name: /Continue with Google/ });
const appleButton = () => screen.getByRole("button", { name: /Continue with Apple/ });
const signInButton = () => screen.getByRole("button", { name: /^Sign in/ });

beforeEach(() => {
  localStorage.clear();
  auth.signIn.mockReset().mockResolvedValue({ error: null });
  auth.signInWithGoogle.mockReset().mockResolvedValue({ error: null });
  auth.signInWithApple.mockReset().mockResolvedValue({ error: null });
  toast.mockReset();
  resend.mockReset().mockResolvedValue({ data: {}, error: null });
});

describe("Login 'Last used' badge", () => {
  it("marks Google when this browser last signed in with Google", () => {
    localStorage.setItem(LAST_SIGN_IN_KEY, "google");
    renderLogin();

    expect(screen.getAllByText("Last used")).toHaveLength(1);
    expect(googleButton()).toHaveAccessibleDescription("Last used");
    expect(signInButton()).not.toHaveAccessibleDescription("Last used");
  });

  it("marks the email sign-in button when that was used last", () => {
    localStorage.setItem(LAST_SIGN_IN_KEY, "email");
    renderLogin();

    expect(screen.getAllByText("Last used")).toHaveLength(1);
    expect(signInButton()).toHaveAccessibleDescription("Last used");
    expect(googleButton()).not.toHaveAccessibleDescription("Last used");
  });

  it("shows no badge on a first visit", () => {
    renderLogin();

    expect(screen.queryByText("Last used")).not.toBeInTheDocument();
    expect(screen.queryByTestId("last-used-frame")).not.toBeInTheDocument();
  });

  it("marks Apple when this browser last signed in with Apple", () => {
    localStorage.setItem(LAST_SIGN_IN_KEY, "apple");
    renderLogin();

    expect(screen.getAllByText("Last used")).toHaveLength(1);
    expect(appleButton()).toHaveAccessibleDescription("Last used");
    expect(googleButton()).not.toHaveAccessibleDescription("Last used");
  });

  it("always puts Google and Apple above the email form", () => {
    for (const stored of ["google", "apple", "email", null]) {
      localStorage.clear();
      if (stored) localStorage.setItem(LAST_SIGN_IN_KEY, stored);
      const { unmount } = render(
        <MemoryRouter initialEntries={["/login"]}>
          <Login />
        </MemoryRouter>
      );

      const following = (a: HTMLElement, b: HTMLElement) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(following(googleButton(), appleButton())).toBe(true);
      expect(following(appleButton(), screen.getByLabelText("Email"))).toBe(true);
      expect(screen.getByText("Or sign in with email")).toBeInTheDocument();
      unmount();
    }
  });
});

describe("Login for someone sent here by a link", () => {
  it("offers sign-up up front, keeping the booking link", () => {
    renderLogin(`/login?returnTo=${encodeURIComponent("/book?therapist=12&service=34")}`);

    expect(screen.getByText("New to Fettle?")).toBeInTheDocument();
    expect(screen.getByText(/Create a free account to book your session/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create a free account" })).toHaveAttribute(
      "href",
      `/signup?returnTo=${encodeURIComponent("/book?therapist=12&service=34")}`
    );
  });

  it("uses plain wording for other links, such as the insurance calculator", () => {
    renderLogin(`/login?returnTo=${encodeURIComponent("/profile?insurer=laya&plan=Prime")}`);

    expect(screen.getByText(/Create a free account to carry on/)).toBeInTheDocument();
  });

  it("explains the bundle after a plain /packages link instead", () => {
    setPackagesIntent();
    renderLogin();

    expect(screen.getByText("Your session bundle")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "I'm new to Fettle, create an account" })).toHaveAttribute("href", "/signup");
    expect(screen.queryByText("New to Fettle?")).not.toBeInTheDocument();
  });

  it("shows neither on a plain visit to sign in", () => {
    renderLogin();

    expect(screen.queryByText("New to Fettle?")).not.toBeInTheDocument();
    expect(screen.queryByText("Your session bundle")).not.toBeInTheDocument();
  });
});

describe("Login before the email is verified", () => {
  async function signInAs(email: string) {
    const user = userEvent.setup();
    renderLogin();
    await user.type(screen.getByLabelText("Email"), email);
    await user.type(screen.getByLabelText("Password"), "a-long-password");
    await user.click(signInButton());
    return user;
  }

  it("explains what to do instead of showing 'Email not confirmed'", async () => {
    auth.signIn.mockResolvedValue({ error: { message: "Email not confirmed", code: "email_not_confirmed" } });
    await signInAs("sam@example.com");

    expect(screen.getByRole("alert")).toHaveTextContent("Verify your email to sign in");
    expect(screen.getByRole("alert")).toHaveTextContent("We sent a link to sam@example.com when you signed up.");
    expect(screen.queryByText(/Email not confirmed/)).not.toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it("sends the verification email again from the notice", async () => {
    auth.signIn.mockResolvedValue({ error: { message: "Email not confirmed", code: "email_not_confirmed" } });
    const user = await signInAs("sam@example.com");
    await user.click(screen.getByRole("button", { name: /Send the email again/ }));

    expect(resend).toHaveBeenCalledWith(expect.objectContaining({ type: "signup", email: "sam@example.com" }));
    expect(await screen.findByText(/Sent to sam@example.com/)).toBeInTheDocument();
  });

  it("drops the notice once the email address is changed", async () => {
    auth.signIn.mockResolvedValue({ error: { message: "Email not confirmed", code: "email_not_confirmed" } });
    const user = await signInAs("sam@example.com");
    await user.type(screen.getByLabelText("Email"), "x");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still says 'Invalid email or password' for a wrong password", async () => {
    auth.signIn.mockResolvedValue({ error: { message: "Invalid login credentials", code: "invalid_credentials" } });
    await signInAs("sam@example.com");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Sign in failed", description: "Invalid email or password. Please try again." })
    );
  });
});

describe("Login with Google or Apple", () => {
  it("goes to Apple from Continue with Apple", async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.click(appleButton());

    expect(auth.signInWithApple).toHaveBeenCalledTimes(1);
    expect(auth.signInWithGoogle).not.toHaveBeenCalled();
    expect(screen.getByText("Connecting to Apple...")).toBeInTheDocument();
  });

  it("says which one failed to start", async () => {
    auth.signInWithApple.mockResolvedValue({ error: new Error("Unsupported provider") });
    const user = userEvent.setup();
    renderLogin();
    await user.click(appleButton());

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Apple sign in failed", description: "Unsupported provider" })
    );
    expect(appleButton()).toBeEnabled();
  });
});
