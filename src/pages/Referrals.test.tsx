// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toast = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/components/layout/DashboardLayout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/referrals/ReferralTutorial", () => ({ ReferralTutorial: () => null }));
vi.mock("@/components/referrals/ReferralTour", () => ({ ReferralTour: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/useReferrals", async (original) => ({
  ...(await original<typeof import("@/hooks/useReferrals")>()),
  useReferrals: () => ({
    data: { code: "FET-ABC123", balance_cents: 0, friends_joined: 0, pending: 0, total_earned_cents: 0, friends: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

import Referrals from "./Referrals";

// Both €20 credits are granted by qualify_referral, after the friend's first
// real-money payment. Nothing comes off the friend's first session, so no
// message a client shares may say it does.
const MONEY_OFF = /\boff\b/i;
const AFTER_PAYING = /each get €20 credit once (you've|they've) paid for (your|their) first session/;

const share = vi.fn();
const open = vi.fn();
const writeText = vi.fn();

beforeEach(() => {
  share.mockResolvedValue(undefined);
  writeText.mockResolvedValue(undefined);
  vi.stubGlobal("open", open);
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<Referrals />);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("what a client shares with a friend", () => {
  it("WhatsApp: credit for both after the friend pays, with the client's link", () => {
    fireEvent.click(screen.getByRole("button", { name: /share on whatsapp/i }));
    const text = new URL(open.mock.calls[0][0]).searchParams.get("text")!;
    expect(text).toMatch(AFTER_PAYING);
    expect(text).not.toMatch(MONEY_OFF);
    expect(text).toContain("/signup?ref=FET-ABC123");
  });

  it("phone share sheet: the title and the message agree", async () => {
    fireEvent.click(screen.getByRole("button", { name: /more options/i }));
    await waitFor(() => expect(share).toHaveBeenCalledOnce());
    const { title, text } = share.mock.calls[0][0];
    expect(title).toBe("Fettle: €20 credit after your first paid session");
    expect(text).toMatch(AFTER_PAYING);
    expect(text).not.toMatch(MONEY_OFF);
  });

  it("copying the code tells the client when the credit arrives", async () => {
    fireEvent.click(screen.getAllByRole("button", { name: /^copy$/i })[0]);
    await waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(writeText).toHaveBeenCalledWith("FET-ABC123");
    const { description } = toast.mock.calls[0][0];
    expect(description).toMatch(AFTER_PAYING);
    expect(description).not.toMatch(MONEY_OFF);
  });
});
