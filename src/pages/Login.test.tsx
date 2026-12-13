// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Login from "./Login";
import { LAST_SIGN_IN_KEY } from "@/lib/lastSignInMethod";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ signIn: vi.fn(), signInWithGoogle: vi.fn(), user: null }),
}));

function renderLogin() {
  render(
    <MemoryRouter initialEntries={["/login"]}>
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
