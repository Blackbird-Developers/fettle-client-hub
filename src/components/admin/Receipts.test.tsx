// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { ReceiptRow, ReceiptsResponse } from "@/lib/adminReceipts";
import { Receipts, ReceiptsBody } from "./Receipts";

const clientQuery = vi.hoisted(() => vi.fn((_email: string | null) => ({ isPending: true })));
const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null, reset: vi.fn() };
vi.mock("@/hooks/useAdmin", () => ({
  useAdminReceipts: () => ({}),
  useClientReceipts: clientQuery,
  useReceiptPdf: () => mutation,
  useResendReceipt: () => mutation,
  useSendReceipts: () => mutation,
  useSetReceiptSeries: () => mutation,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

// Sample data only.
function row(id: number, date: string, overrides: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    appointmentId: id,
    start: `${date}T10:30:00+0000`,
    date,
    time: "10:30",
    startSerial: 0,
    firstName: "Sam",
    lastName: "Sample",
    email: "sam@example.com",
    type: "Individual Therapy Session (50 min)",
    therapist: "Therapist A",
    calendarId: 111,
    kind: "therapy",
    accreditation: "IACP Accredited",
    amount: 85,
    listPrice: 85,
    source: "acuity_card",
    detail: null,
    status: "ready",
    warnings: [],
    ...overrides,
  };
}

function response(rows: ReceiptRow[], extra: Partial<ReceiptsResponse> = {}): ReceiptsResponse {
  return {
    date: "2026-12-18",
    rows,
    skipped: { cancelled: 0, notSessions: 0 },
    counts: { ready: rows.length, check: 0, unpaid: 0, free: 0, insurer: 0 },
    readyTotal: rows.length * 85,
    notices: [],
    diagnostics: { appointments: rows.length, rows: rows.length, acuityRequests: 1, stripeRequests: 0, durationMs: 1 },
    sending: {
      available: true,
      nextNumber: "FE6016T",
      issued: { "3": { receiptNumber: "FE6001T", amount: 85, issuedAt: "2026-12-01T10:00:00Z", sentAt: "2026-12-01T10:00:00Z", sendCount: 1, lastError: null } },
    },
    ...extra,
  };
}

const rows = [row(1, "2023-05-04"), row(2, "2024-02-15"), row(3, "2026-11-30")];

describe("ReceiptsBody, one client's sessions", () => {
  it("shows each session's date and starts with nothing ticked", () => {
    render(<ReceiptsBody data={response(rows, { email: "sam@example.com" })} scope={{ email: "sam@example.com" }} />);
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("columnheader", { name: "When" })).toBeTruthy();
    expect(table.getByText("Thu 4 May 2023")).toBeTruthy();
    expect(table.getByText("Thu 15 Feb 2024")).toBeTruthy();
    const boxes = table.getAllByRole("checkbox", { name: /Receipt for/ });
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box.getAttribute("data-state")).toBe("unchecked");
    expect(screen.getByRole("button", { name: "Send receipts" })).toBeTruthy();
    // The issued one offers its receipt options instead of a tick box.
    expect(table.getByText(/FE6001T/)).toBeTruthy();
  });

  it("lets staff tick the past sessions they need", () => {
    render(<ReceiptsBody data={response(rows, { email: "sam@example.com" })} scope={{ email: "sam@example.com" }} />);
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Receipt for/ })[0]);
    expect(screen.getByRole("button", { name: "Send 1 receipt" })).toBeTruthy();
  });

  it("says when the email has no sessions", () => {
    render(<ReceiptsBody data={response([], { email: "nobody@example.com" })} scope={{ email: "nobody@example.com" }} />);
    expect(screen.getByText(/No sessions found for this email/)).toBeTruthy();
  });
});

describe("ReceiptsBody, one day", () => {
  it("still ticks the day's ready sessions and shows times only", () => {
    const day = [row(1, "2026-12-17"), row(2, "2026-12-17")];
    render(<ReceiptsBody data={response(day, { date: "2026-12-17" })} />);
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("columnheader", { name: "Time" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send 2 receipts" })).toBeTruthy();
  });
});

describe("Receipts, By client", () => {
  it("asks for a full email, then looks up that client only", () => {
    render(
      <MemoryRouter initialEntries={["/admin/receipts?find=client"]}>
        <Receipts />
      </MemoryRouter>,
    );
    const box = screen.getByLabelText("Client's email");
    fireEvent.change(box, { target: { value: "sam@example" } });
    fireEvent.click(screen.getByRole("button", { name: "Find sessions" }));
    expect(screen.getByText("Type the client's full email address.")).toBeTruthy();
    expect(clientQuery).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: " Sam@Example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Find sessions" }));
    expect(clientQuery).toHaveBeenLastCalledWith("sam@example.com");
    expect(screen.getByText("All sessions for sam@example.com, up to today")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Loading sessions" })).toBeTruthy();
  });
});
