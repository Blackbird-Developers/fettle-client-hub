// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotBookedBody } from "./NotBookedBack";
import type { NotBookedResponse } from "@/lib/adminNotBooked";
import { blankFollowup } from "@/lib/customerFollowups";

const mocks = vi.hoisted(() => ({ followups: [] as unknown[] }));
vi.mock("@/hooks/useAdmin", () => ({
  useAdminNotBooked: vi.fn(),
  useFollowupsForPage: () => ({ followups: mocks.followups, unavailable: null, outcomesUnavailable: null, ready: true }),
}));
vi.mock("@/components/admin/FollowupActions", () => ({
  FollowupActions: ({ customerName, contactedBefore }: { customerName: string; contactedBefore?: boolean }) => (
    <span>{contactedBefore ? `${customerName} contacted before` : "actions"}</span>
  ),
}));

afterEach(() => {
  cleanup();
  mocks.followups = [];
});

const at = (iso: string) => Date.parse(iso);
const data: NotBookedResponse = {
  generatedAt: "2026-12-10T12:00:00Z",
  data: { lastRefreshedAt: "2026-12-10T11:00:00Z", historyComplete: true },
  range: { from: "2026-11-11", to: "2026-12-10" },
  calendarId: null,
  hours: 24,
  therapists: [{ id: 1, name: "Lisa Kelly" }],
  totals: { checked: 10, bookedBack: 7, notBooked: 2, bookedLate: 1, bookBackRate: 0.7, waiting: 3, unverified: 0 },
  rows: [
    { customerKey: "email:ann@x.ie", sessionId: 3, sessionAt: at("2026-12-01T10:00:00Z"), service: "individual", calendarId: 1, therapist: "Lisa Kelly", sessions: 5, sessionsWithTherapist: 3, bundle: "using", status: "not_booked", bookedAt: null, nextSessionAt: null, name: "Ann Byrne", email: "ann@x.ie", phone: null, sessionType: null },
    { customerKey: "email:bo@x.ie", sessionId: 4, sessionAt: at("2026-12-02T10:00:00Z"), service: "individual", calendarId: 1, therapist: "Lisa Kelly", sessions: 1, sessionsWithTherapist: 1, bundle: "none", status: "not_booked", bookedAt: null, nextSessionAt: null, name: "Bo Ryan", email: "bo@x.ie", phone: null, sessionType: null },
    { customerKey: "email:cy@x.ie", sessionId: 5, sessionAt: at("2026-12-03T10:00:00Z"), service: "couples", calendarId: 1, therapist: "Lisa Kelly", sessions: 2, sessionsWithTherapist: 2, bundle: "had", status: "booked_late", bookedAt: at("2026-12-08T09:00:00Z"), nextSessionAt: at("2026-12-15T10:00:00Z"), name: "Cy Walsh", email: "cy@x.ie", phone: null, sessionType: null },
  ],
};

describe("NotBookedBody", () => {
  it("lists clients with no booking, their therapist, sessions and bundle", () => {
    render(<NotBookedBody data={data} show="not_booked" onShow={() => {}} />);
    expect(screen.getByText("70%")).toBeTruthy();
    expect(screen.getByText("Ann Byrne")).toBeTruthy();
    expect(screen.getByText("Bo Ryan")).toBeTruthy();
    expect(screen.queryByText("Cy Walsh")).toBeNull();
    expect(screen.getByText("3 with them")).toBeTruthy();
    expect(screen.getByText("On a bundle")).toBeTruthy();
  });

  it("switches to clients who booked later", () => {
    const onShow = vi.fn();
    render(<NotBookedBody data={data} show="booked_late" onShow={onShow} />);
    expect(screen.getByText("Cy Walsh")).toBeTruthy();
    expect(screen.getByText("Had a bundle")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /No booking yet/ }));
    expect(onShow).toHaveBeenCalledWith("not_booked");
  });

  it("shows the not contacted first, with a tab per status", () => {
    mocks.followups = [{ ...blankFollowup("email:bo@x.ie"), outcome: "follow_up_later", outcome_at: "2026-12-03T10:00:00Z" }];
    render(<NotBookedBody data={data} show="not_booked" onShow={() => {}} />);
    expect(screen.getByRole("radio", { name: "Not contacted (1)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Ann Byrne")).toBeTruthy();
    expect(screen.queryByText("Bo Ryan")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Continue later (1)" }));
    expect(screen.getByText("Bo Ryan")).toBeTruthy();
    expect(screen.queryByText("Ann Byrne")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Booked (0)" }));
    expect(screen.getByText('No one here is marked "Booked".')).toBeTruthy();
  });

  it("only counts contact since the session they haven't booked after", () => {
    const contacted = (key: string, contacted_at: string) => ({ ...blankFollowup(key), contacted: true, contacted_at });
    mocks.followups = [
      contacted("email:ann@x.ie", "2026-11-20T10:00:00Z"),
      contacted("email:bo@x.ie", "2026-12-03T10:00:00Z"),
    ];
    render(<NotBookedBody data={data} show="not_booked" onShow={() => {}} />);
    expect(screen.getByRole("radio", { name: "Not contacted (1)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Ann Byrne contacted before")).toBeTruthy();
    expect(screen.queryByText("Bo Ryan")).toBeNull();
    expect(screen.getByRole("radio", { name: "Contacted, no outcome (1)" })).toBeTruthy();
  });
});
