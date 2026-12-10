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
    defaultTherapistPay: 45,
    defaultPayTherapists: 0,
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
    expect(screen.queryByText(/Set therapist pay/)).toBeNull();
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

  it("links to Therapist pay while some therapists are on the default", () => {
    state.data = response({ defaultPayTherapists: 3 });
    const { container } = renderInRouter();
    expect(container.textContent).toMatch(/3 therapists in these figures are counted at the €45 default/);
    expect(screen.getByRole("link", { name: "Set therapist pay" }).getAttribute("href")).toBe("/admin/therapist-pay");
  });
});
