// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ValueResponse } from "@/lib/adminMarketing";
import type { ValueMonth } from "../../../../supabase/functions/admin-analytics/value.ts";
import { FirstThirtyDaysBoard } from "./FirstThirtyDaysBoard";

const state = vi.hoisted(() => ({ data: undefined as ValueResponse | undefined }));
vi.mock("@/hooks/useAdmin", () => ({
  useAdminValue: () => ({ data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() }),
}));

afterEach(cleanup);

const month = (over: Partial<ValueMonth>): ValueMonth => ({
  month: "2026-10-01",
  newClients: 40,
  paying: 30,
  bundleBuyers: 8,
  cash: 8000,
  cashByKind: { session: 4000, bundle: 4000, assessment: 0, psychiatry: 0, other: 0 },
  cashPerClient: 200,
  sessions: 60,
  therapistPay: 2700,
  grossProfit: 5300,
  grossProfitPerClient: 132.5,
  spendIncVat: 6000,
  costPerClient: 150,
  payback: 0.88,
  cashPayback: 1.33,
  incomplete: false,
  ...over,
});

const response = (over: Partial<ValueResponse> = {}): ValueResponse => {
  const { month: _m, ...totals } = month({});
  return {
    generatedAt: "2026-12-10T10:00:00Z",
    range: { from: "2026-10-01", to: "2026-10-31" },
    months: [month({})],
    totals,
    windowDays: 30,
    standardRates: [
      { from: 1, to: 3, pay: 40 },
      { from: 4, to: 7, pay: 42 },
      { from: 8, to: null, pay: 45 },
    ],
    payments: { lastRefreshedAt: "2026-12-10T09:00:00Z", copiedFrom: null, refundsIncluded: true },
    ...over,
  };
};

const renderInRouter = () =>
  render(
    <MemoryRouter>
      <FirstThirtyDaysBoard range={{ from: "2026-10-01", to: "2026-10-31" }} />
    </MemoryRouter>
  );

describe("FirstThirtyDaysBoard", () => {
  it("shows gross profit per client against ad cost and the payback", () => {
    state.data = response();
    renderInRouter();
    expect(screen.getByText("€133")).toBeTruthy();
    expect(screen.getByText("€150")).toBeTruthy();
    expect(screen.getByText("0.9×")).toBeTruthy();
    expect(screen.getByText("Short of the ad cost")).toBeTruthy();
    expect(screen.getByText("20%")).toBeTruthy();
  });

  it("warns while older payments are still being copied", () => {
    state.data = response({
      payments: { lastRefreshedAt: "2026-12-10T09:00:00Z", copiedFrom: "2026-10-15", refundsIncluded: false },
    });
    renderInRouter();
    expect(screen.getByText(/still being copied/)).toBeTruthy();
    expect(screen.getByText(/refunds aren't taken off yet/)).toBeTruthy();
  });

  it("states the standard rates and links to Therapist pay", () => {
    state.data = response();
    const { container } = renderInRouter();
    expect(container.textContent).toMatch(/sessions 1–3 €40, sessions 4–7 €42, sessions 8\+ €45/);
    expect(screen.getByRole("link", { name: "set on the Therapist pay page" }).getAttribute("href")).toBe("/admin/therapist-pay");
  });
});
