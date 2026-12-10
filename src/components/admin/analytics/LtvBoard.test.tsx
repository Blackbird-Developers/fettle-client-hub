// @vitest-environment jsdom
import "@/test/setupDom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LtvBody } from "./LtvBoard";
import type { LtvResponse } from "@/lib/adminLtv";
import { buildHistories, type SessionRow } from "../../../../supabase/functions/admin-analytics/logic.ts";
import { ltvReport } from "../../../../supabase/functions/admin-analytics/ltv.ts";

const at = (iso: string) => Date.parse(iso);
const row = (id: number, key: string, when: string): SessionRow => ({
  id,
  customerKey: key,
  at: at(when),
  createdAt: at(when) - 86400000,
  kind: "therapy",
  bookedByClient: true,
  calendarId: 1,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
});

function response(paymentsFrom: string | null = null): LtvResponse {
  const report = ltvReport({
    histories: buildHistories([
      row(1, "email:a@x.ie", "2025-02-03T10:00:00Z"),
      row(2, "email:a@x.ie", "2025-02-10T10:00:00Z"),
      row(3, "email:b@x.ie", "2025-02-12T10:00:00Z"),
    ]),
    payments: [{ at: at("2025-02-02T10:00:00Z"), email: "a@x.ie", amount: 19000, kind: "session" }],
    days: [],
    params: { count: 24 },
    now: at("2026-12-10T12:00:00Z"),
    paymentsFrom,
  });
  return {
    ...report,
    generatedAt: "2026-12-10T12:00:00Z",
    data: {
      lastRefreshedAt: "2026-12-10T11:00:00Z",
      historyComplete: true,
      historyFrom: null,
      paymentsRefreshedAt: "2026-12-10T11:00:00Z",
      paymentsFrom,
      paymentsReady: true,
    },
    params: { count: 24 },
  };
}

vi.mock("@/hooks/useAdmin", () => ({ useAdminLtv: vi.fn() }));

afterEach(cleanup);

describe("LtvBody", () => {
  it("shows gross profit per client at each horizon and the cohort table", () => {
    render(<LtvBody data={response()} />);
    // €190 over 2 clients, less 3 sessions at €40 over 2 clients = €35.
    expect(screen.getByText("Gross profit per client, 6 months")).toBeTruthy();
    expect(screen.getAllByText("€35.00").length).toBeGreaterThan(0);
    expect(screen.getByText("No starting month is 24 months old yet")).toBeTruthy();
    expect(screen.getByText("Feb 2025")).toBeTruthy();
    expect(screen.getByText("Average (1 months)")).toBeTruthy();
  });

  it("says when Stripe payments only cover part of the range", () => {
    render(<LtvBody data={response("2025-06-01")} />);
    expect(screen.getByText(/Stripe payments are copied from Jun 2025 on/)).toBeTruthy();
  });
});
