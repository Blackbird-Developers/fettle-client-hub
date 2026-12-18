// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@/lib/liveSessions";
import { PaymentBadge, UnpaidSoonCard } from "./UnpaidSessions";

const mocks = vi.hoisted(() => ({
  slots: vi.fn(),
  reschedule: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({
  fetchRescheduleSlots: mocks.slots,
  useSessionActions: () => ({
    reschedule: { mutateAsync: mocks.reschedule, isPending: false },
    cancel: { mutateAsync: mocks.cancel, isPending: false },
  }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { first_name: "Sam" } }) }));

const NOW = Date.parse("2026-12-16T12:00:00Z");
const session = (id: number, name: string, patch: Partial<LiveSession> = {}): LiveSession => ({
  id,
  customerKey: `email:c${id}@example.com`,
  name,
  email: `c${id}@example.com`,
  phone: "087 000 0001",
  kind: "therapy",
  therapist: "Sample Therapist",
  startsAt: NOW + 60 * 60_000,
  endsAt: NOW + 110 * 60_000,
  sessionNumber: 3,
  onBundle: false,
  nextAt: null,
  ...patch,
});
const unpaid = session(1, "Ann Archer", {
  payment: { status: "overdue", colour: "red", paidBy: null, priceCents: 9500, check: false, note: null, labels: ["Card Declined"] },
  therapistEmail: "therapist@example.com",
});
const paid = session(2, "Bo Byrne", {
  payment: { status: "paid", colour: "green", paidBy: "bundle", priceCents: 9500, check: false, note: null, labels: [] },
});

beforeEach(() => {
  mocks.slots.mockReset();
  mocks.reschedule.mockReset();
  mocks.cancel.mockReset();
});

describe("UnpaidSoonCard", () => {
  it("lists only the unpaid sessions, with ways to reach the client and therapist", () => {
    render(<UnpaidSoonCard sessions={[unpaid, paid]} paymentCheck="ok" />);
    const list = within(screen.getByRole("list", { name: "Not paid, starting soon" }));
    expect(list.getByText("Ann Archer")).toBeTruthy();
    expect(list.queryByText("Bo Byrne")).toBeNull();
    expect(list.getByText("Past the 48-hour deadline")).toBeTruthy();
    expect(list.getByText("€95 due")).toBeTruthy();
    expect(list.getByText("Card Declined")).toBeTruthy();
    expect(list.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:0870000001");
    const whatsapp = decodeURIComponent(list.getByRole("link", { name: "WhatsApp" }).getAttribute("href") ?? "");
    expect(whatsapp).toContain("Hi Ann, Sam here from Fettle! Just a quick reminder that payment");
    expect(list.getByRole("link", { name: "Email client" }).getAttribute("href")).toMatch(/^mailto:c1%40example\.com\?subject=/);
    const therapist = decodeURIComponent(list.getByRole("link", { name: "Email therapist" }).getAttribute("href") ?? "");
    expect(therapist).toContain("mailto:therapist@example.com");
    expect(therapist).toContain("Hi Sample,");
  });

  it("shows nothing when everyone has paid", () => {
    const { container } = render(<UnpaidSoonCard sessions={[paid]} paymentCheck="ok" />);
    expect(container.textContent).toBe("");
  });

  it("says so, and accuses nobody, when payments couldn't be checked", () => {
    render(<UnpaidSoonCard sessions={[unpaid]} paymentCheck="unavailable" />);
    expect(screen.getByText(/couldn't be checked just now, so nobody is shown as unpaid/)).toBeTruthy();
    expect(screen.queryByText("Ann Archer")).toBeNull();
  });

  it("cancels in Acuity with the note and email choice", async () => {
    mocks.cancel.mockResolvedValue({ ok: true });
    render(<UnpaidSoonCard sessions={[unpaid]} paymentCheck="ok" />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Cancel Ann's session?")).toBeTruthy();
    fireEvent.change(dialog.getByLabelText("Note in Acuity"), { target: { value: "Not paid after two reminders" } });
    fireEvent.click(dialog.getByRole("checkbox"));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel session" }));
    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledWith({ appointmentId: 1, emailClient: false, reason: "Not paid after two reminders" })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the dialog open with Acuity's reason when a cancel fails", async () => {
    mocks.cancel.mockRejectedValue(new Error("Acuity didn't cancel the session."));
    render(<UnpaidSoonCard sessions={[unpaid]} paymentCheck="ok" />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel session" }));
    expect(await screen.findByText("Acuity didn't cancel the session.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("moves a session to an open time picked from Acuity", async () => {
    mocks.slots.mockImplementation(async (_id: number, date?: string) =>
      date ? { times: ["2026-12-17T10:00:00+0000", "2026-12-17T15:00:00+0000"] } : { dates: ["2026-12-17", "2026-12-19"] }
    );
    mocks.reschedule.mockResolvedValue({ ok: true });
    render(<UnpaidSoonCard sessions={[unpaid]} paymentCheck="ok" />);
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(await dialog.findByRole("button", { name: "Thu, 17 Dec" }));
    expect(mocks.slots).toHaveBeenLastCalledWith(1, "2026-12-17");
    fireEvent.click(await dialog.findByRole("button", { name: "15:00" }));
    fireEvent.click(dialog.getByRole("button", { name: "Move to Thu, 17 Dec at 15:00" }));
    await waitFor(() =>
      expect(mocks.reschedule).toHaveBeenCalledWith({ appointmentId: 1, datetime: "2026-12-17T15:00:00+0000", emailClient: true })
    );
  });
});

describe("PaymentBadge", () => {
  it("says paid, noted in Acuity, not paid, or to check", () => {
    const { rerender } = render(<PaymentBadge session={paid} />);
    expect(screen.getByText("Paid")).toBeTruthy();
    rerender(<PaymentBadge session={unpaid} />);
    expect(screen.getByText("Not paid")).toBeTruthy();
    rerender(<PaymentBadge session={{ ...paid, payment: { ...paid.payment!, paidBy: "acuity" } }} />);
    expect(screen.getByText("Paid (noted in Acuity)")).toBeTruthy();
    rerender(<PaymentBadge session={{ ...paid, payment: { ...paid.payment!, paidBy: "stripe_note", check: true } }} />);
    expect(screen.getByText("Paid, check")).toBeTruthy();
    rerender(<PaymentBadge session={session(3, "Cy")} />);
    expect(screen.queryByText(/Paid|Not paid/)).toBeNull();
  });
});
