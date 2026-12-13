// @vitest-environment jsdom
import "@/test/setupDom";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentRedirectHandler } from "./PaymentRedirectHandler";
import Packages from "@/pages/Packages";
import { PACKAGES_INTENT_KEY } from "@/lib/packagesIntent";

const redirect = vi.hoisted(() => ({ state: { isHandling: false, status: "success", type: "package" } as Record<string, unknown> }));
vi.mock("@/hooks/usePaymentRedirectReturn", () => ({ usePaymentRedirectReturn: () => redirect.state }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, loading: false }) }));

function renderAt(path: string) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <PaymentRedirectHandler />
        <Routes>
          <Route path="/dashboard" element={<p>dashboard page</p>} />
          <Route path="/sessions" element={<p>sessions page</p>} />
          <Route path="/packages" element={<Packages />} />
          <Route path="/get-started" element={<p>get started page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { invalidate };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("PaymentRedirectHandler", () => {
  it("after a bundle is bought, goes to the dashboard without reopening the bundle list", () => {
    redirect.state = { isHandling: false, status: "success", type: "package" };
    const { invalidate } = renderAt("/sessions");

    expect(screen.getByText("Package Activated!")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["user-packages"] });

    act(() => vi.advanceTimersByTime(2500));

    expect(screen.getByText("dashboard page")).toBeInTheDocument();
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBeNull();
  });

  it("after a session is booked, goes to My Sessions", () => {
    redirect.state = { isHandling: false, status: "success", type: "session" };
    const { invalidate } = renderAt("/dashboard");

    act(() => vi.advanceTimersByTime(2500));

    expect(screen.getByText("sessions page")).toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
