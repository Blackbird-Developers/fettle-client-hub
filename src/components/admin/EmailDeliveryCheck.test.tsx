// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliveryCheckRun } from "@/lib/emailDeliveryCheck";
import { EmailDeliveryCheck } from "./EmailDeliveryCheck";

// Made-up runs; the hooks are replaced so nothing is fetched.
const state = vi.hoisted(() => ({
  checks: { data: undefined as DeliveryCheckRun[] | undefined, isLoading: false, isError: false, error: null },
  runner: { mutate: vi.fn(), isPending: false, isError: false, error: null as Error | null },
}));
vi.mock("@/hooks/useEmailDeliveryCheck", () => ({
  useEmailDeliveryChecks: () => state.checks,
  useRunDeliveryCheck: () => state.runner,
}));

const run = (over: Partial<DeliveryCheckRun> = {}): DeliveryCheckRun => ({
  id: "a",
  ranAt: "2026-12-17T10:30:05Z",
  trigger: "schedule",
  status: "pass",
  windowFrom: "2026-12-16T10:15:00Z",
  windowTo: "2026-12-17T10:15:00Z",
  alerted: false,
  checks: [
    { id: "sends", status: "pass", summary: "All 42 emails sent in the last 24 hours were delivered.", problems: [], counts: { sent: 42, delivered: 42 } },
    { id: "schedules", status: "pass", summary: "All 4 email jobs are on and ran when planned (291 runs in 24 hours).", problems: [], counts: {} },
    { id: "resend", status: "pass", summary: "Resend accepted and delivered a test email.", problems: [], counts: {} },
    { id: "domain", status: "pass", summary: "notifications.fettle.ie is verified with Resend.", problems: [], counts: {} },
  ],
  ...over,
});

beforeEach(() => {
  state.checks = { data: [], isLoading: false, isError: false, error: null };
  state.runner = { mutate: vi.fn(), isPending: false, isError: false, error: null };
});

describe("EmailDeliveryCheck", () => {
  it("says when no check has run, and can run one", () => {
    render(<EmailDeliveryCheck />);
    expect(screen.getByText(/No check has run yet/)).toBeTruthy();
    expect(screen.getByText(/it emails art@blackbird\.marketing/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run check now" }));
    expect(state.runner.mutate).toHaveBeenCalledOnce();
  });

  it("shows a passing run with each check", () => {
    state.checks.data = [run()];
    render(<EmailDeliveryCheck />);
    expect(screen.getByText("All good")).toBeTruthy();
    expect(screen.getByText("All 42 emails sent in the last 24 hours were delivered.")).toBeTruthy();
    expect(screen.getByText("Test email")).toBeTruthy();
    expect(screen.queryByText("Recent checks")).toBeNull();
  });

  it("shows problems with what to do, and the history", () => {
    const failing = run({
      id: "b",
      status: "fail",
      alerted: true,
      checks: [
        {
          id: "sends",
          status: "fail",
          summary: "40 of 42 emails delivered: 2 emails bounced.",
          problems: [{ issue: "bounced", count: 2, status: "fail", subject: "payment_reminder" }],
          counts: { sent: 42, delivered: 40 },
        },
        ...run().checks.slice(1),
      ],
    });
    state.checks.data = [failing, run({ id: "c", ranAt: "2026-12-16T10:30:05Z" })];
    render(<EmailDeliveryCheck />);
    expect(screen.getAllByText("Problem found").length).toBeGreaterThan(0);
    expect(screen.getByText(/: 2 bounced$/)).toBeTruthy();
    expect(screen.getByText(/Check it with the person/)).toBeTruthy();
    expect(screen.getByText(/alert emailed/)).toBeTruthy();
    expect(screen.getByText("Recent checks")).toBeTruthy();
    expect(screen.getByText("Emails sent", { selector: "td" })).toBeTruthy();
  });

  it("shows a running check and a failed run", () => {
    state.checks.data = [run()];
    state.runner = { mutate: vi.fn(), isPending: true, isError: true, error: new Error("Forbidden") };
    render(<EmailDeliveryCheck />);
    expect(screen.getByRole("button", { name: /Checking/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("alert").textContent).toContain("Forbidden");
  });
});
