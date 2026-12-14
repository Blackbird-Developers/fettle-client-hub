// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordForm } from "./ChangePasswordForm";

const h = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  changePassword: vi.fn(),
  sendPasswordLink: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/lib/auth/changePassword", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/changePassword")>()),
  changePassword: h.changePassword,
  sendPasswordLink: h.sendPasswordLink,
}));

const emailUser = { id: "u1", email: "sam@example.test", app_metadata: { provider: "email", providers: ["email"] } };
const googleUser = { id: "u2", email: "alex@example.test", app_metadata: { provider: "google", providers: ["google"] } };

async function fillIn(current: string, next: string, confirm: string) {
  if (current) await userEvent.type(screen.getByLabelText("Current Password"), current);
  if (next) await userEvent.type(screen.getByLabelText("New Password"), next);
  if (confirm) await userEvent.type(screen.getByLabelText("Confirm Password"), confirm);
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Update Password" }));

beforeEach(() => {
  h.user = emailUser;
  h.changePassword.mockReset().mockResolvedValue({ ok: true });
  h.sendPasswordLink.mockReset().mockResolvedValue(true);
  h.toast.mockReset();
});

describe("ChangePasswordForm", () => {
  it("changes the password and clears the form", async () => {
    render(<ChangePasswordForm />);

    await fillIn("old-password", "new-password", "new-password");
    await submit();

    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Password changed" })),
    );
    expect(h.changePassword).toHaveBeenCalledWith("sam@example.test", "old-password", "new-password");
    expect(screen.getByLabelText("Current Password")).toHaveValue("");
    expect(screen.getByLabelText("New Password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm Password")).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("checks the new password before sending anything", async () => {
    render(<ChangePasswordForm />);

    await fillIn("old-password", "short", "short");
    await submit();

    expect(screen.getByRole("alert")).toHaveTextContent("at least 8 characters");
    expect(h.changePassword).not.toHaveBeenCalled();
  });

  it("says so when the current password is wrong, and clears that once they type", async () => {
    h.changePassword.mockResolvedValue({ ok: false, problem: "wrong_current" });
    render(<ChangePasswordForm />);

    await fillIn("not-it", "new-password", "new-password");
    await submit();

    expect(await screen.findByRole("alert")).toHaveTextContent("That isn't your current password");
    expect(screen.getByLabelText("New Password")).toHaveValue("new-password");
    expect(h.toast).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText("Current Password"), "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers a reset email for a forgotten current password", async () => {
    render(<ChangePasswordForm />);

    await userEvent.click(screen.getByRole("button", { name: "Email me a link to reset it" }));

    expect(h.sendPasswordLink).toHaveBeenCalledWith("sam@example.test");
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to sam@example.test");
  });

  it("tells a Google-only client there is no password, and offers to set one", async () => {
    h.user = googleUser;
    render(<ChangePasswordForm />);

    expect(screen.getByText(/You sign in with Google/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Current Password")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Email me a link to set one" }));

    expect(h.sendPasswordLink).toHaveBeenCalledWith("alex@example.test");
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to alex@example.test");
  });

  it("says so when the email can't be sent", async () => {
    h.sendPasswordLink.mockResolvedValue(false);
    h.user = googleUser;
    render(<ChangePasswordForm />);

    await userEvent.click(screen.getByRole("button", { name: "Email me a link to set one" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't send the email");
  });
});
