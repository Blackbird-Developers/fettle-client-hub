// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Signup from "./Signup";

const signUp = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ signUp, signInWithGoogle: vi.fn(), user: null }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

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
  from.mockReset();
});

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
