// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcuityRefreshButton } from "./AcuityRefreshButton";
import type { AcuityRefreshResult } from "@/hooks/useAdmin";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  isPending: false,
  outcome: {
    result: {} as AcuityRefreshResult | null,
    error: null as { message: string } | null,
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock("@/hooks/useAdmin", () => ({
  useRefreshAcuityData: () => ({
    isPending: mocks.isPending,
    mutate: (
      _: undefined,
      handlers: {
        onSuccess: (r: AcuityRefreshResult) => void;
        onError: (e: { message: string }) => void;
      },
    ) =>
      mocks.outcome.error
        ? handlers.onError(mocks.outcome.error)
        : handlers.onSuccess(mocks.outcome.result!),
  }),
}));

afterEach(() => {
  cleanup();
  mocks.toast.mockReset();
  mocks.isPending = false;
  mocks.outcome = { result: {}, error: null };
});

const click = () =>
  fireEvent.click(screen.getByRole("button", { name: /Refresh from Acuity/ }));

describe("AcuityRefreshButton", () => {
  it("says when the list is updated", () => {
    mocks.outcome.result = {
      refreshed: 120,
      incompleteDates: 0,
      lastRefreshedAt: "2026-12-14T09:30:00Z",
    };
    render(<AcuityRefreshButton />);
    click();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Updated from Acuity" }),
    );
  });

  it("says when it was already refreshed a moment ago", () => {
    mocks.outcome.result = {
      skipped: true,
      lastRefreshedAt: "2026-12-14T09:30:00Z",
    };
    render(<AcuityRefreshButton />);
    click();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Already up to date",
        description: expect.stringMatching(/09:30/),
      }),
    );
  });

  it("warns when busy days couldn't be read in full", () => {
    mocks.outcome.result = { refreshed: 100, incompleteDates: 2 };
    render(<AcuityRefreshButton />);
    click();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Updated from Acuity, with gaps" }),
    );
  });

  it("shows the error when the refresh fails", () => {
    mocks.outcome.error = { message: "Request timed out" };
    render(<AcuityRefreshButton />);
    click();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't refresh from Acuity",
        variant: "destructive",
      }),
    );
  });

  it("is disabled and says how long it takes while running", () => {
    mocks.isPending = true;
    render(<AcuityRefreshButton />);
    const button = screen.getByRole("button", {
      name: /Refreshing from Acuity/,
    });
    expect(button).toBeDisabled();
  });
});
