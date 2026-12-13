// @vitest-environment jsdom
import "@/test/setupDom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { TherapistSession } from "@/lib/therapistArea";

const schedule = vi.fn();
const client = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock("@/hooks/useTherapist", () => ({
  useTherapistAccount: () => ({ data: { calendar_id: 1, calendar_name: "Sam Therapist" } }),
  useTherapistSchedule: (...args: unknown[]) => schedule(...args),
  useTherapistClient: (...args: unknown[]) => client(...args),
}));

import Therapist from "./Therapist";

function session(overrides: Partial<TherapistSession> = {}): TherapistSession {
  return {
    id: 1,
    start: "2026-12-14T10:00:00+0000",
    durationMinutes: 50,
    type: "Individual Therapy",
    canceled: false,
    client: { key: "email:jo@example.com", name: "Jo Client", email: "jo@example.com", phone: "087 123 4567" },
    joinUrl: "https://zoom.us/j/123",
    intake: [{ name: "Intake", fields: [{ label: "How did you hear about us?", value: "A friend" }] }],
    labels: [],
    sessionNumber: 3,
    nextSessionAt: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

function scheduleResult(sessions: TherapistSession[]) {
  return {
    data: { calendarName: "Sam Therapist", from: "2026-12-14", to: "2026-12-14", sessions },
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T09:50:00Z"));
  client.mockReturnValue({
    data: { client: session().client, completed: 2, upcoming: 1, sessions: [] },
    isLoading: false,
    isError: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  schedule.mockReset();
});

describe("Therapist area", () => {
  it("lists today's sessions with an open Join call link", () => {
    schedule.mockReturnValue(
      scheduleResult([session(), session({ id: 2, start: "2026-12-14T15:00:00+0000", client: { ...session().client, name: "Ali Later" } })]),
    );
    render(<Therapist />);
    expect(schedule).toHaveBeenCalledWith({ from: "2026-12-14", to: "2026-12-14" });
    expect(screen.getByText("Jo Client")).toBeTruthy();
    expect(screen.getAllByText(/Session 3 together/)).toHaveLength(2);
    const joins = screen.getAllByText("Join call");
    // 10:00 is within 15 minutes: a live link. 15:00 is not open yet.
    expect(joins[0].closest("a")?.getAttribute("href")).toBe("https://zoom.us/j/123");
    expect(joins[1].closest("button")?.hasAttribute("disabled")).toBe(true);
  });

  it("opens the details panel with contact details and form answers", () => {
    schedule.mockReturnValue(scheduleResult([session()]));
    render(<Therapist />);
    fireEvent.click(screen.getByRole("button", { name: /Jo Client/ }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText("jo@example.com").closest("a")?.getAttribute("href")).toBe("mailto:jo@example.com");
    expect(within(panel).getByText("087 123 4567").closest("a")?.getAttribute("href")).toBe("tel:0871234567");
    expect(within(panel).getByText("A friend")).toBeTruthy();
    expect(within(panel).getByText("2 completed, 1 booked")).toBeTruthy();
    expect(client).toHaveBeenCalledWith("email:jo@example.com");
  });

  it("marks cancelled and no-show sessions", () => {
    schedule.mockReturnValue(
      scheduleResult([session({ canceled: true }), session({ id: 2, start: "2026-12-14T08:00:00+0000", labels: ["No Show"] })]),
    );
    render(<Therapist />);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("No show")).toBeTruthy();
  });

  it("shows an empty state and errors", () => {
    schedule.mockReturnValue(scheduleResult([]));
    render(<Therapist />);
    expect(screen.getByText("No sessions today.")).toBeTruthy();
    cleanup();
    schedule.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: new Error("Acuity is down"), isFetching: false, refetch: vi.fn() });
    render(<Therapist />);
    expect(screen.getByText("Acuity is down")).toBeTruthy();
  });
});
