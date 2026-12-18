// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type ReconRow, type ReconciliationResponse, monthlyTotals } from "@/lib/adminReconciliation";
import { ReconciliationBody } from "./Reconciliation";

const NOW = Date.parse("2026-12-18T12:00:00Z");
vi.mock("@/hooks/useNow", () => ({ useNow: () => NOW }));
vi.mock("@/hooks/useAdmin", () => ({ useReconciliation: () => ({}) }));

const DAY = 86_400_000;
function row(id: number, name: string, patch: Partial<ReconRow> = {}): ReconRow {
  return {
    id,
    customerKey: `email:c${id}@example.com`,
    name,
    email: `c${id}@example.com`,
    phone: "087 000 0001",
    type: "Individual Therapy Session",
    kind: "therapy",
    therapist: "Sample Therapist",
    calendarId: 1,
    at: NOW - 5 * DAY,
    createdAt: NOW - 30 * DAY,
    priceCents: 9500,
    status: "held_unpaid",
    colour: "red",
    paidBy: null,
    paidAt: null,
    paymentId: null,
    onTime: null,
    deadline: NOW - 7 * DAY,
    labels: [],
    check: false,
    note: null,
    ...patch,
  };
}

const rows: ReconRow[] = [
  row(1, "Ann Archer", { labels: ["Card Declined"] }),
  row(2, "Bo Byrne", { status: "paid", colour: "green", paidBy: "stripe_email", paidAt: NOW - 4 * DAY, onTime: false }),
  row(3, "Cy Carey", { status: "paid", colour: "green", paidBy: "stripe_booking", paidAt: NOW - 9 * DAY, onTime: true }),
  row(4, "Di Daly", { at: NOW + DAY, status: "overdue", colour: "red", deadline: NOW - DAY }),
  row(5, "Ed Egan", { at: NOW + 5 * DAY, status: "in_time", colour: "orange", deadline: NOW + 3 * DAY }),
  row(6, "Fi Flynn", { at: NOW + 6 * DAY, status: "paid", colour: "green", paidBy: "bundle" }),
];

const data = (patch: Partial<ReconciliationResponse> = {}): ReconciliationResponse => ({
  generatedAt: new Date(NOW).toISOString(),
  from: "2025-12-01",
  to: "2027-02-16",
  rows,
  months: monthlyTotals(rows, ["2026-11", "2026-12"]),
  freshness: {
    acuityAt: "2026-12-18T11:30:00Z",
    stripeAt: "2026-12-18T11:37:00Z",
    acuityFilledFrom: null,
    stripeFilledFrom: null,
  },
  paymentsWithoutEmail: 3,
  ...patch,
});

describe("ReconciliationBody", () => {
  it("lists upcoming sessions not paid yet, red first, with when to pay by", () => {
    render(<ReconciliationBody data={data()} />);
    const list = within(screen.getByRole("table", { name: "Upcoming sessions not paid" }));
    const names = list.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1].textContent);
    expect(names[0]).toContain("Di Daly");
    expect(names[1]).toContain("Ed Egan");
    expect(list.queryByText("Fi Flynn")).toBeNull();
    expect(list.getByText(/^Pay by /)).toBeTruthy();
  });

  it("shows the year's never-paid total and the freshness of both copies", () => {
    render(<ReconciliationBody data={data()} />);
    expect(screen.getByText(/Stripe payments copied up to 18 Dec, 11:37/)).toBeTruthy();
    expect(screen.getByText(/3 Stripe payments have no email/)).toBeTruthy();
    // Held so far: Ann never paid, Bo paid late, Cy paid on time.
    expect(screen.getByText("€95 · 33% of sessions held")).toBeTruthy();
    expect(screen.getByText("After the 48-hour deadline · 33%")).toBeTruthy();
  });

  it("starts the past sessions on the ones never paid and switches tabs", () => {
    render(<ReconciliationBody data={data()} />);
    const past = screen.getByRole("table", { name: "Past sessions" });
    expect(within(past).getByText("Ann Archer")).toBeTruthy();
    expect(within(past).getByText("Card Declined")).toBeTruthy();
    expect(within(past).queryByText("Bo Byrne")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Paid late (1)" }));
    const late = within(screen.getByRole("table", { name: "Past sessions" }));
    expect(late.getByText("Bo Byrne")).toBeTruthy();
    expect(late.getByText(/matched by the client's email · 14 Dec 2026, late/)).toBeTruthy();
  });

  it("finds a client by search", () => {
    render(<ReconciliationBody data={data()} />);
    fireEvent.click(screen.getByRole("radio", { name: "All (3)" }));
    fireEvent.change(screen.getByLabelText("Search sessions"), { target: { value: "carey" } });
    const table = within(screen.getByRole("table", { name: "Past sessions" }));
    expect(table.getByText("Cy Carey")).toBeTruthy();
    expect(table.queryByText("Ann Archer")).toBeNull();
  });

  it("warns while older months are still being filled in", () => {
    render(
      <ReconciliationBody
        data={data({ freshness: { acuityAt: null, stripeAt: null, acuityFilledFrom: "2026-03-01", stripeFilledFrom: null } })}
      />
    );
    expect(screen.getByText("Older months are still being checked")).toBeTruthy();
    expect(screen.getByText(/from 2026-03-01 onwards so far/)).toBeTruthy();
  });
});

describe("ReconciliationBody, payments noted in Acuity", () => {
  it("shows them as paid, noted in Acuity, not as something to check", () => {
    const noted = row(9, "Gus Grant", { status: "paid", colour: "green", paidBy: "acuity" });
    render(<ReconciliationBody data={data({ rows: [...rows, noted] })} />);
    fireEvent.click(screen.getByRole("radio", { name: "Paid (3)" }));
    const table = within(screen.getByRole("table", { name: "Past sessions" }));
    expect(table.getByText("Paid (noted in Acuity)")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "To check (0)" })).toBeTruthy();
  });
});
