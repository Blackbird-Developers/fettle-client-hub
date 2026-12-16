// @vitest-environment jsdom
import "@/test/setupDom";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CustomerFollowup, blankFollowup } from "@/lib/customerFollowups";
import type { LiveSession } from "@/lib/liveSessions";
import { LiveSessionAlerts } from "./LiveSessionAlerts";
import { LiveSessionsBody } from "./LiveSessions";

const mocks = vi.hoisted(() => ({
  followups: [] as unknown[],
  sessions: [] as unknown[],
  fresh: null as unknown[] | null,
  toast: vi.fn(),
  desktop: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({
  useFollowupsForPage: () => ({ followups: mocks.followups, unavailable: null, outcomesUnavailable: null, ready: true }),
  useReloadFollowups: () => vi.fn(),
  useLiveSessions: () => ({
    data: { sessions: mocks.sessions },
    refetch: async () => ({ data: { sessions: mocks.fresh ?? mocks.sessions } }),
  }),
  useCustomerFollowups: () => ({ data: mocks.followups, refetch: async () => ({ data: mocks.followups }) }),
}));
vi.mock("@/hooks/useChatInbox", () => ({ desktopAlertsState: () => "unsupported", showDesktopAlert: mocks.desktop }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { first_name: "Sam" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("./FollowupActions", () => ({
  FollowupActions: ({ contactedBefore }: { contactedBefore?: boolean }) => (
    <span>{contactedBefore ? "actions, contacted before" : "actions"}</span>
  ),
}));

const MIN = 60_000;
const NOW = Date.parse("2026-12-16T12:00:00Z");
const session = (id: number, name: string, endsInMinutes: number, patch: Partial<LiveSession> = {}): LiveSession => ({
  id,
  customerKey: `email:c${id}@example.com`,
  name,
  email: `c${id}@example.com`,
  phone: "087 000 0001",
  kind: "therapy",
  therapist: "Sample Therapist",
  startsAt: NOW + (endsInMinutes - 50) * MIN,
  endsAt: NOW + endsInMinutes * MIN,
  sessionNumber: 3,
  onBundle: false,
  nextAt: null,
  ...patch,
});
const body = (sessions: LiveSession[], now = NOW) =>
  render(<LiveSessionsBody data={{ generatedAt: "", sessions, incompleteDates: [] }} now={now} />);

beforeEach(() => {
  mocks.followups = [];
  mocks.sessions = [];
  mocks.fresh = null;
  mocks.toast.mockClear();
  mocks.desktop.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("LiveSessionsBody", () => {
  const ended = session(1, "Ann Archer", -6, { sessionNumber: 1 });
  const booked = session(2, "Bo Byrne", -20, { nextAt: Date.parse("2026-12-23T10:00:00Z") });
  const live = session(3, "Cy Carey", 12);
  const soon = session(4, "Di Daly", 90);

  it("shows who's in session, who starts soon, and who to contact with a call link", () => {
    body([ended, booked, live, soon]);
    const now = within(screen.getByRole("list", { name: "In session now" }));
    expect(now.getByText("Cy Carey")).toBeTruthy();
    expect(now.getByText("12 min left")).toBeTruthy();
    expect(now.getByText("Nothing booked next")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Starting soon" })).getByText("Di Daly")).toBeTruthy();

    const list = within(screen.getByRole("list", { name: "Clients whose session ended" }));
    expect(list.getByText("Ann Archer")).toBeTruthy();
    expect(list.getByText("First session")).toBeTruthy();
    expect(list.getByText(/Ended 6 min ago, at 11:54/)).toBeTruthy();
    expect(list.getByRole("link", { name: "Call Ann Archer" })).toHaveAttribute("href", "tel:0870000001");
    expect(list.queryByText("Bo Byrne")).toBeNull();
  });

  it("doesn't offer a call to someone still in their session", () => {
    body([live]);
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
    expect(screen.getByText(/No one to contact right now/)).toBeTruthy();
  });

  it("shows clients with a next session under their own tab, with no call button", () => {
    body([ended, booked]);
    fireEvent.click(screen.getByRole("radio", { name: "Next one booked (1)" }));
    expect(screen.getByText("Bo Byrne")).toBeTruthy();
    expect(screen.getByText(/Next session Wed, 23 Dec/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  });

  it("still lists a client who was contacted before this session", () => {
    const old: CustomerFollowup = {
      ...blankFollowup(ended.customerKey),
      contacted: true,
      contacted_at: "2026-12-01T10:00:00Z",
    };
    mocks.followups = [old];
    body([ended]);
    expect(screen.getByText("Ann Archer")).toBeTruthy();
    expect(screen.getByText("actions, contacted before")).toBeTruthy();
  });

  it("splits Next one booked by the session each client just had", () => {
    body([ended, booked, session(6, "Fi Flynn", -30, { sessionNumber: 1, nextAt: NOW + 10_000 * MIN }), live]);
    const steps = within(screen.getByRole("list", { name: "Next one booked, by session" }));
    const first = within(steps.getByText("Session 1 → 2").closest("li") as HTMLElement);
    expect(first.getByText("1")).toBeTruthy();
    expect(first.getByText(/of\s+2 booked/)).toBeTruthy();
    const third = within(steps.getByText("Session 3 → 4").closest("li") as HTMLElement);
    expect(third.getByText(/of\s+1 booked/)).toBeTruthy();
    expect(within(steps.getByText("Session 2 → 3").closest("li") as HTMLElement).getByText("No one")).toBeTruthy();
    expect(steps.getByRole("button", { name: "Session 1 to 2: 1 of 2 booked" })).toBeTruthy();
    expect(steps.queryByRole("button", { name: /Session 2 to 3/ })).toBeNull();
  });

  it("shows only a box's clients when it's picked, until it's picked again or a tile is clicked", () => {
    const third = session(7, "Gus Grey", -40);
    body([ended, booked, third]);
    const list = () => within(screen.getByRole("list", { name: "Clients whose session ended" }));
    const box = screen.getByRole("button", { name: "Session 1 to 2: 0 of 1 booked" });
    expect(list().getByText("Gus Grey")).toBeTruthy();

    fireEvent.click(box);
    expect(box).toHaveAttribute("aria-pressed", "true");
    expect(list().getByText("Ann Archer")).toBeTruthy();
    expect(list().queryByText("Gus Grey")).toBeNull();
    expect(screen.getByText("Only showing")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "To contact (1)" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Next one booked (0)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Next one booked (0)" }));
    expect(screen.getByText("No clients from Session 1 → 2 here. Try another tab, or show everyone.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect(screen.getByText("Bo Byrne")).toBeTruthy();
    expect(screen.queryByText("Only showing")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Session 3 to 4: 1 of 2 booked" }));
    expect(screen.getByText("Bo Byrne")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Session 3 to 4: 1 of 2 booked" }));
    expect(screen.queryByText("Only showing")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Session 1 to 2: 0 of 1 booked" }));
    fireEvent.click(screen.getByRole("button", { name: /To contact.*Show these clients/ }));
    expect(screen.queryByText("Only showing")).toBeNull();
    expect(list().getByText("Gus Grey")).toBeTruthy();
  });

  it("dates a session that ended yesterday", () => {
    body([session(5, "Ed Egan", -16 * 60)]);
    expect(screen.getByText(/at Tue, 15 Dec, 20:00/)).toBeTruthy();
  });
});

describe("LiveSessionAlerts", () => {
  const run = async (onLivePage: boolean) => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
    render(
      <MemoryRouter>
        <LiveSessionAlerts onLivePage={onLivePage} />
      </MemoryRouter>
    );
    expect(mocks.toast).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(70_000);
    });
  };

  it("tells the team once when a session ends with nothing booked", async () => {
    mocks.sessions = [session(1, "Ann Archer", 1), session(2, "Bo Byrne", -30)];
    await run(false);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect(mocks.toast.mock.calls[0][0].title).toBe("Ann Archer's session just ended");
  });

  it("stays quiet if they booked in the last minute", async () => {
    mocks.sessions = [session(1, "Ann Archer", 1)];
    mocks.fresh = [session(1, "Ann Archer", 1, { nextAt: NOW + 10_000 * MIN })];
    await run(false);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.desktop).not.toHaveBeenCalled();
  });

  it("shows no toast on the page itself, and names no one in the desktop alert", async () => {
    mocks.sessions = [session(1, "Ann Archer", 1)];
    await run(true);
    expect(mocks.toast).not.toHaveBeenCalled();
    // jsdom's window has no focus, as when staff are in another window.
    expect(mocks.desktop).toHaveBeenCalledTimes(1);
    expect(mocks.desktop.mock.calls[0].join(" ")).not.toContain("Ann");
  });
});
