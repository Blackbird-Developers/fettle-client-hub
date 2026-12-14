// @vitest-environment jsdom
import "@/test/setupDom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESEND_COOLDOWN_MS, ResendVerification } from "./ResendVerification";

const resend = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { resend } } }));

const button = () => screen.queryByRole("button", { name: /Send the email again/ });

async function clickSend() {
  await act(async () => {
    fireEvent.click(button()!);
  });
}

beforeEach(() => resend.mockReset().mockResolvedValue({ data: {}, error: null }));
afterEach(() => vi.useRealTimers());

describe("ResendVerification", () => {
  it("sends the email again and says so", async () => {
    render(<ResendVerification email="sam@example.com" />);
    await clickSend();

    expect(resend).toHaveBeenCalledWith(expect.objectContaining({ type: "signup", email: "sam@example.com" }));
    expect(screen.getByRole("status")).toHaveTextContent("Sent to sam@example.com. It can take a minute to arrive.");
    expect(button()).toBeNull();
  });

  it("brings the button back after a minute", async () => {
    vi.useFakeTimers();
    render(<ResendVerification email="sam@example.com" />);
    await clickSend();
    expect(button()).toBeNull();

    act(() => vi.advanceTimersByTime(RESEND_COOLDOWN_MS));
    expect(button()).not.toBeNull();
  });

  it("asks them to wait when an email went very recently", async () => {
    resend.mockResolvedValue({ data: {}, error: { status: 429, message: "For security purposes..." } });
    render(<ResendVerification email="sam@example.com" />);
    await clickSend();

    expect(screen.getByRole("status")).toHaveTextContent("Please wait a minute, then try again.");
    expect(button()).toBeEnabled();
  });

  it("says when it couldn't send", async () => {
    resend.mockResolvedValue({ data: {}, error: { status: 500, message: "Error sending confirmation email" } });
    render(<ResendVerification email="sam@example.com" />);
    await clickSend();

    expect(screen.getByRole("status")).toHaveTextContent("We couldn't send it just now.");
  });
});
