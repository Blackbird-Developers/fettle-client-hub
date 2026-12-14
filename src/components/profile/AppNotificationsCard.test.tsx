// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppNotificationSettings } from "@/lib/notificationPreferences";
import { AppNotificationsCard } from "./AppNotificationsCard";

const h = vi.hoisted(() => ({
  fetch: vi.fn(),
  save: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/lib/notificationPreferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notificationPreferences")>()),
  fetchAppNotificationSettings: h.fetch,
  saveNotificationPreferences: h.save,
}));

function settings(hasApp: boolean, raw: Record<string, unknown> = {}): AppNotificationSettings {
  return {
    hasApp,
    raw,
    preferences: {
      session_reminders: raw.session_reminders !== false,
      booking_updates: raw.booking_updates !== false,
      payment_reminders: raw.payment_reminders !== false,
      credit_updates: raw.credit_updates !== false,
    },
  };
}

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AppNotificationsCard />
    </QueryClientProvider>,
  );
}

const switchFor = (name: string) => screen.getByRole("switch", { name });

beforeEach(() => {
  h.fetch.mockReset();
  h.save.mockReset();
  h.toast.mockReset();
});

describe("AppNotificationsCard", () => {
  it("shows nothing to a client without the app", async () => {
    h.fetch.mockResolvedValue(settings(false));

    const { container } = renderCard();

    await waitFor(() => expect(h.fetch).toHaveBeenCalledWith("user-1"));
    expect(screen.queryByText("App notifications")).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the four app settings with what is saved", async () => {
    h.fetch.mockResolvedValue(settings(true, { payment_reminders: false }));

    renderCard();

    expect(await screen.findByText("App notifications")).toBeInTheDocument();
    expect(switchFor("Session reminders")).toBeChecked();
    expect(switchFor("Booking updates")).toBeChecked();
    expect(switchFor("Payment reminders")).not.toBeChecked();
    expect(switchFor("Bundle updates")).toBeChecked();
    expect(screen.getByText(/Emails aren't affected/)).toBeInTheDocument();
  });

  it("saves a change and keeps the switch where the client put it", async () => {
    h.fetch.mockResolvedValue(settings(true, { payment_reminders: false, quiet_hours: "22-07" }));
    h.save.mockResolvedValue(undefined);

    renderCard();
    await userEvent.click(await screen.findByRole("switch", { name: "Session reminders" }));

    await waitFor(() =>
      expect(h.save).toHaveBeenCalledWith("user-1", {
        quiet_hours: "22-07",
        session_reminders: false,
        booking_updates: true,
        payment_reminders: false,
        credit_updates: true,
      }),
    );
    await waitFor(() => expect(switchFor("Session reminders")).not.toBeDisabled());
    expect(switchFor("Session reminders")).not.toBeChecked();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("puts the switch back and says so when saving fails", async () => {
    h.fetch.mockResolvedValue(settings(true));
    h.save.mockRejectedValue(new Error("network"));

    renderCard();
    await userEvent.click(await screen.findByRole("switch", { name: "Bundle updates" }));

    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't save that setting", variant: "destructive" }),
      ),
    );
    expect(switchFor("Bundle updates")).toBeChecked();
  });
});
