// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Login from "./Login";
import { LAST_SIGN_IN_KEY } from "@/lib/lastSignInMethod";
import { setPackagesIntent } from "@/lib/packagesIntent";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ signIn: vi.fn(), signInWithGoogle: vi.fn(), user: null }),
}));

function renderLogin(path = "/login") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Login />
    </MemoryRouter>
  );
}

const googleButton = () => screen.getByRole("button", { name: /Continue with Google/ });
const signInButton = () => screen.getByRole("button", { name: /^Sign in/ });

beforeEach(() => localStorage.clear());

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

  it("puts Google first, above the email form, when Google was used last", () => {
    localStorage.setItem(LAST_SIGN_IN_KEY, "google");
    renderLogin();

    expect(googleButton().compareDocumentPosition(signInButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Or sign in with email")).toBeInTheDocument();
    expect(screen.queryByText("Or continue with")).not.toBeInTheDocument();
  });

  it("keeps the usual order, email first, otherwise", () => {
    for (const stored of ["email", null]) {
      localStorage.clear();
      if (stored) localStorage.setItem(LAST_SIGN_IN_KEY, stored);
      const { unmount } = render(
        <MemoryRouter initialEntries={["/login"]}>
          <Login />
        </MemoryRouter>
      );

      expect(signInButton().compareDocumentPosition(googleButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByText("Or continue with")).toBeInTheDocument();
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
