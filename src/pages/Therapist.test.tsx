// @vitest-environment jsdom
import "@/test/setupDom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { TherapistSession } from "@/lib/therapistArea";

const schedule = vi.fn();
const client = vi.fn();
const markAttendance = vi.fn();
const addComment = vi.fn();
const comments = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock("@/hooks/useTherapist", () => ({
  useTherapistAccount: () => ({ data: { calendar_id: 1, calendar_name: "Sam Therapist" } }),
  useTherapistSchedule: (...args: unknown[]) => schedule(...args),
  useTherapistClient: (...args: unknown[]) => client(...args),
  useTherapistComments: (...args: unknown[]) => comments(...args),
  useMarkAttendance: () => ({ mutate: markAttendance, isPending: false, isSuccess: false }),
  useAddComment: () => ({ mutate: addComment, isPending: false }),
  useDeleteComment: () => ({ mutate: vi.fn(), isPending: false }),
}));

import Therapist from "./Therapist";

function session(overrides: Partial<TherapistSession> = {}): TherapistSession {
  return {
    id: 1,
    start: "2026-12-14T10:00:00+0000",
    durationMinutes: 50,
    type: "Individual Therapy",
    canceled: false,
    client: { name: "Jo Client" },
    joinUrl: "https://zoom.us/j/123",
    intake: [{ name: "Intake", fields: [{ label: "How did you hear about us?", value: "A friend" }] }],
    labels: [],
    sessionNumber: 3,
    nextSessionAt: "2026-12-21T10:00:00.000Z",
    attendance: null,
    commentCount: 0,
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
  comments.mockReturnValue({
    data: {
      comments: [
        { id: "c1", appointmentId: 1, sessionStart: "2026-12-07T10:00:00Z", body: "Asked about evening slots.", createdAt: "2026-12-07T11:00:00Z", mine: true },
      ],
    },
    isLoading: false,
    isError: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  schedule.mockReset();
  markAttendance.mockReset();
  addComment.mockReset();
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

  it("opens the details panel with form answers and no contact details", () => {
    schedule.mockReturnValue(scheduleResult([session()]));
    render(<Therapist />);
    fireEvent.click(screen.getByRole("button", { name: /Jo Client/ }));
    const panel = screen.getByRole("dialog");
    expect(panel.querySelector('a[href^="mailto:"], a[href^="tel:"]')).toBeNull();
    expect(within(panel).getByText(/Contact details stay with the care team/)).toBeTruthy();
    expect(within(panel).getByText("A friend")).toBeTruthy();
    expect(within(panel).getByText("2 completed, 1 booked")).toBeTruthy();
    expect(client).toHaveBeenCalledWith(1);
  });

  it("marks cancelled and no-show sessions", () => {
    schedule.mockReturnValue(
      scheduleResult([
        session({ canceled: true }),
        session({
          id: 2,
          start: "2026-12-14T08:00:00+0000",
          labels: ["NO SHOW"],
          attendance: { status: "no_show", source: "acuity", markedAt: null, acuitySync: null, keptLabel: null },
        }),
      ]),
    );
    render(<Therapist />);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("No-show")).toBeTruthy();
    // The Acuity label itself isn't shown twice.
    expect(screen.queryByText("NO SHOW")).toBeNull();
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

  it("offers only a late cancellation before the session starts", () => {
    schedule.mockReturnValue(scheduleResult([session()]));
    render(<Therapist />);
    fireEvent.click(screen.getByRole("button", { name: /Jo Client/ }));
    const panel = screen.getByRole("dialog");
    const group = within(panel).getByRole("group", { name: "Attendance" });
    expect(within(group).getByRole("button", { name: "Attended" }).hasAttribute("disabled")).toBe(true);
    expect(within(group).getByRole("button", { name: "No-show" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(group).getByRole("button", { name: "Late cancellation" }));
    expect(markAttendance).toHaveBeenCalledWith({ appointmentId: 1, status: "late_cancel" }, expect.anything());
    expect(within(panel).getByText(/Attended and No-show open once the session starts/)).toBeTruthy();
  });

  it("flags finished sessions that still need attendance", () => {
    schedule.mockReturnValue(
      scheduleResult([
        session({ id: 2, start: "2026-12-14T08:00:00+0000" }),
        session({ id: 3, start: "2026-12-14T07:00:00+0000", attendance: { status: "attended", source: "hub", markedAt: null, acuitySync: "synced", keptLabel: null } }),
      ]),
    );
    render(<Therapist />);
    expect(screen.getByText("Attendance not marked")).toBeTruthy();
    expect(screen.getByText("Attended")).toBeTruthy();
    expect(screen.getByText(/1 session still needs attendance/)).toBeTruthy();
  });

  it("explains when Acuity kept the care team's label", () => {
    schedule.mockReturnValue(
      scheduleResult([
        session({
          start: "2026-12-14T08:00:00+0000",
          labels: ["Card Declined"],
          attendance: { status: "no_show", source: "hub", markedAt: null, acuitySync: "kept_label", keptLabel: "Card Declined" },
        }),
      ]),
    );
    render(<Therapist />);
    fireEvent.click(screen.getByRole("button", { name: /Jo Client/ }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByRole("button", { name: "No-show" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(panel).getByText(/keeps its "Card Declined" label/)).toBeTruthy();
    expect(within(panel).getByText(/The care team has been told/)).toBeTruthy();
  });

  it("sends a note to the care team and lists earlier ones", () => {
    schedule.mockReturnValue(scheduleResult([session()]));
    render(<Therapist />);
    fireEvent.click(screen.getByRole("button", { name: /Jo Client/ }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText("Asked about evening slots.")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Delete this note" })).toBeTruthy();
    const send = within(panel).getByRole("button", { name: /Send to care team/ });
    expect(send.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(panel).getByLabelText("Note for the care team"), { target: { value: "  Moving to fortnightly.  " } });
    fireEvent.click(send);
    expect(addComment).toHaveBeenCalledWith({ appointmentId: 1, body: "Moving to fortnightly." }, expect.anything());
    expect(comments).toHaveBeenCalledWith(1);
  });
});
