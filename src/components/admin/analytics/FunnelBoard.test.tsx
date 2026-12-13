// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardComparison } from "@/lib/adminAnalytics";
import type { FunnelResponse } from "@/lib/adminFunnel";
import { type FunnelFilters, type FunnelSession, funnelReport } from "../../../../supabase/functions/admin-analytics/funnel.ts";
import { FunnelBoard } from "./FunnelBoard";

const state = vi.hoisted(() => ({ data: null as unknown, queries: [] as string[] }));

vi.mock("@/hooks/useAdmin", () => ({
  useAdminFunnel: (query: string) => {
    state.queries.push(query);
    return { data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() };
  },
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const range = { from: "2026-11-01", to: "2026-11-30" };
const T = Date.parse("2026-11-10T12:00:00Z");
const FULL = ["booking_page_view", "step:who", "step:slot", "step:history", "step:details", "step:plan", "step:review", "step:pay", "booking_payment_submitted", "booking_completed"];

function s(over: Partial<FunnelSession>): FunnelSession {
  return {
    startedAt: T,
    flow: "website",
    bookingFlow: "quiz_v2_time_first",
    device: "mobile",
    clickTherapist: "Lisa Kelly",
    therapist: "Lisa Kelly",
    service: "individual",
    markers: ["booking_page_redirect", ...FULL],
    failReasons: [],
    referralSource: "Google",
    utmSource: null,
    ...over,
  };
}

function response(
  sessions: FunnelSession[],
  trackingStart: string | null = "2026-11-05T09:00:00Z",
  over: Partial<FunnelFilters> = {},
): FunnelResponse {
  const filters = { flow: null, form: null, device: null, path: null, service: null, therapist: null, ...over };
  return { generatedAt: new Date().toISOString(), trackingStart, params: { range, filters }, funnel: funnelReport(sessions, { range, filters }) };
}

const POPUP = ["booking_page_view", "booking_plan_selected", "step:slot", "booking_time_selected", "booking_payment_initiated"];
const popup = (markers: string[]) => s({ bookingFlow: "website_quiz", clickTherapist: null, therapist: null, markers });

let location = "";
function LocationProbe() {
  location = useLocation().search;
  return null;
}

function renderBoard(initial = "/admin", compare: BoardComparison = null) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <FunnelBoard range={range} compare={compare} />
      <LocationProbe />
    </MemoryRouter>
  );
}

beforeEach(() => {
  cleanup();
  state.queries = [];
});

describe("FunnelBoard", () => {
  it("shows the steps, the biggest drop and the therapist table", () => {
    state.data = response([
      s({}),
      s({ markers: ["booking_page_redirect", "booking_page_view", "step:who", "step:slot"] }),
      s({ clickTherapist: "Judith Malone", therapist: "Judith Malone", markers: ["booking_page_redirect", "booking_page_view", "step:slot"], failReasons: [] }),
      s({ markers: [...FULL.slice(0, 8), "booking_payment_failed"], failReasons: ["slot_unavailable"], referralSource: null }),
    ]);
    renderBoard();

    expect(screen.getByText("Tracking since 5 Nov 2026")).toBeTruthy();
    expect(screen.getByText("Biggest drop: Date & time")).toBeTruthy();
    expect(screen.getByText(/left on this step and never reached About you/)).toBeTruthy();
    expect(screen.getByText(/2 left here: 0 picked a time but didn't continue/)).toBeTruthy();
    const steps = screen.getByRole("list", { name: "How far visitors get" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(10);

    const table = screen.getByRole("columnheader", { name: "Book Now clicks" }).closest("table")!;
    const lisa = within(table).getByRole("button", { name: "Lisa Kelly" }).closest("tr")!;
    // clicks, opened, reached payment, booked, conversion, matching
    expect(within(lisa).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Lisa Kelly", "2", "3", "2", "1", "33%", "0"]);

    expect(screen.getByText("Time was just taken")).toBeTruthy();
    expect(screen.getByText("Google")).toBeTruthy();
  });

  it("shows time per step and what followed the time help", () => {
    state.data = response([
      s({ stepSeconds: { "step:slot": 80 }, markers: [...FULL, "booking_time_help_opened", "booking_time_help_therapist"] }),
      s({ markers: ["booking_page_view", "step:slot", "booking_time_help_opened", "booking_time_help_call"] }),
    ]);
    renderBoard();
    expect(screen.getByText(/Average time 1m 20s · median 1m 20s/)).toBeTruthy();
    expect(screen.getByText(/1 took another therapist's time \(1 booked\) · 1 went to the free call page/)).toBeTruthy();
    expect(screen.getByText(/1 left here:.* · 1 went to the free call page/)).toBeTruthy();
  });

  it("still works with an admin-analytics from before step times and time help", () => {
    const old = response([s({}), s({ markers: ["booking_page_view", "step:slot"] })]);
    delete (old.funnel as Partial<typeof old.funnel>).timeHelp;
    old.funnel.stages.forEach((stage) => delete (stage as Partial<typeof stage>).time);
    delete (old.funnel.slotExits as Partial<typeof old.funnel.slotExits>).freeCall;
    state.data = old;
    renderBoard();
    expect(screen.getByText(/1 left here: .* 1 didn't pick a time\./)).toBeTruthy();
  });

  it("filters by therapist when a name is clicked, and sends it in the query", async () => {
    state.data = response([s({})]);
    renderBoard();
    await userEvent.click(screen.getByRole("button", { name: "Lisa Kelly" }));
    expect(location).toContain("ftherapist=Lisa+Kelly");
    expect(state.queries.at(-1)).toContain("therapist=Lisa+Kelly");
    expect(state.queries.at(-1)).toContain("action=funnel");
    await userEvent.click(screen.getByRole("button", { name: /Clear filters/ }));
    expect(location).not.toContain("ftherapist");
  });

  it("compares with a second request for the other period, same filters", () => {
    state.data = response([s({}), s({ markers: ["booking_page_redirect", "booking_page_view"] })]);
    renderBoard("/admin?fdevice=mobile", { preset: "previous", range: { from: "2026-10-02", to: "2026-10-31" } });
    const compareQuery = state.queries.find((q) => q.includes("from=2026-10-02"));
    expect(compareQuery).toContain("to=2026-10-31");
    expect(compareQuery).toContain("device=mobile");
    expect(screen.getByText("Compared with 2 Oct – 31 Oct 2026")).toBeTruthy();
    // The mock answers both periods with the same visits.
    expect(screen.getAllByText(/^±0( \(±0%\))? vs previous period$/).length).toBe(3);
    expect(screen.getByText("±0.0 pts vs previous period")).toBeTruthy();
  });

  it("shows no changes with compare off", () => {
    state.data = response([s({})]);
    renderBoard();
    expect(screen.queryByText(/vs previous period/)).toBeNull();
    expect(state.queries.every((q) => q.includes("from=2026-11-01"))).toBe(true);
  });

  it("compares the booking forms and filters the tab to one", async () => {
    state.data = response([
      s({}),
      s({ bookingFlow: "website_quiz", clickTherapist: null, markers: ["booking_page_view", "step:slot"] }),
      s({ bookingFlow: "website_quiz", clickTherapist: null, markers: ["booking_page_view", "step:slot", "booking_payment_initiated", "booking_payment_submitted", "booking_completed"] }),
      s({ bookingFlow: "website_free_call", clickTherapist: null, therapist: null, markers: ["booking_free_call_booked"] }),
    ]);
    renderBoard();

    const table = screen.getByRole("columnheader", { name: "Free calls booked" }).closest("table")!;
    const popup = within(table).getByRole("button", { name: "Booking popup" }).closest("tr")!;
    // opened, reached payment, booked, conversion, free calls
    expect(within(popup).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Booking popup", "2", "1", "1", "50%", "0"]);
    const call = within(table).getByRole("button", { name: "Free care call page" }).closest("tr")!;
    expect(within(call).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Free care call page", "0", "0", "0", "–", "1"]);
    expect(within(table).getByRole("button", { name: "Booking wizard (Book a Session)" })).toBeTruthy();
    expect(screen.getByLabelText("Booking form")).toBeTruthy();

    await userEvent.click(within(table).getByRole("button", { name: "Booking popup" }));
    expect(location).toContain("fform=website_quiz");
    expect(state.queries.at(-1)).toContain("form=website_quiz");
    expect(within(table).getByRole("button", { name: "Booking popup" }).getAttribute("aria-pressed")).toBe("true");

    // Selecting it again clears the filter.
    await userEvent.click(within(table).getByRole("button", { name: "Booking popup" }));
    expect(location).not.toContain("fform");
  });

  it("shows the booking popup's own steps and cards", () => {
    state.data = response(
      [
        popup(POPUP.slice(0, 2)),
        popup(POPUP.slice(0, 3)),
        popup(POPUP.slice(0, 3)),
        popup([...POPUP.slice(0, 3), "booking_no_availability"]),
        popup(POPUP.slice(0, 4)),
        popup(POPUP),
        popup(["booking_page_view", "booking_bundle_handoff"]),
      ],
      "2026-11-05T09:00:00Z",
      { form: "website_quiz" },
    );
    renderBoard("/admin?fform=website_quiz");

    const steps = screen.getByRole("list", { name: "How far visitors get" });
    const labels = within(steps).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent!.replace("biggest drop", ""));
    expect(labels).toEqual(["1. Opened the popup", "2. Chose a plan", "3. Date & time", "4. Picked a time", "5. Payment form", "6. Pressed Pay", "7. Booked"]);
    expect(within(steps).queryByText(/About you|Pressed Let's begin|Review/)).toBeNull();
    expect(screen.getByText(/1 chose a bundle and were sent to My Fettle/)).toBeTruthy();
    expect(screen.getByText(/3 left here: 1 saw no open times · 2 didn't pick a time\./)).toBeTruthy();
    expect(screen.getByText(/The details form sends no event yet/)).toBeTruthy();

    // No Book Now card: those clicks open the booking wizard, not the popup.
    expect(screen.queryByText("Book Now clicks", { selector: "p" })).toBeNull();
    expect(screen.getByText("Opened a booking form")).toBeTruthy();
    expect(screen.getByText("Booking popup", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("Reached payment", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("0 sessions · 1 sent to My Fettle for a bundle")).toBeTruthy();
  });

  it("shows only the shared steps when the visits used forms with different steps", () => {
    state.data = response([s({}), popup(POPUP), popup(POPUP.slice(0, 2))]);
    renderBoard();
    const steps = screen.getByRole("list", { name: "How far visitors get" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(3);
    expect(within(steps).getByText("2. Reached payment")).toBeTruthy();
    expect(screen.getByText(/only the steps every form has are shown/)).toBeTruthy();
    expect(screen.getByText("Book Now clicks", { selector: "p" })).toBeTruthy();
  });

  it("explains that the free care call page has no steps", () => {
    state.data = response(
      [s({ bookingFlow: "website_free_call", clickTherapist: null, therapist: null, markers: ["booking_free_call_booked"] })],
      "2026-11-05T09:00:00Z",
      { form: "website_free_call" },
    );
    renderBoard("/admin?fform=website_free_call");
    expect(screen.getByText(/reports only the calls booked, so it has no steps to show: 1 booked/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "How far visitors get" })).toBeNull();
  });

  it("shows the wizard's steps from an admin-analytics from before steps per form", () => {
    const old = response([s({}), popup(POPUP)]);
    delete (old.funnel as Partial<typeof old.funnel>).stepSet;
    delete (old.funnel as Partial<typeof old.funnel>).bookNowApplies;
    state.data = old;
    renderBoard();
    expect(screen.getByText("Book Now clicks", { selector: "p" })).toBeTruthy();
    expect(screen.getByText(/Steps a visitor never sees still count as passed/)).toBeTruthy();
  });

  it("keeps a form from a shared link and sends it with the comparison", () => {
    state.data = response([s({ bookingFlow: "website_profile" })]);
    renderBoard("/admin?fform=website_profile", { preset: "previous", range: { from: "2026-10-02", to: "2026-10-31" } });
    expect(state.queries.every((q) => q.includes("form=website_profile"))).toBe(true);
    expect(screen.getByLabelText("Booking form").textContent).toContain("Therapist profiles");
  });

  it("hides the booking forms with an admin-analytics from before them", () => {
    const old = response([s({})]);
    delete (old.funnel as Partial<typeof old.funnel>).byForm;
    delete (old.funnel.options as Partial<typeof old.funnel.options>).forms;
    state.data = old;
    renderBoard();
    expect(screen.queryByText("By booking form")).toBeNull();
    expect(screen.queryByLabelText("Booking form")).toBeNull();
    expect(screen.getByText("How far visitors get")).toBeTruthy();
  });

  it("explains when nothing has been recorded yet", () => {
    state.data = response([], null);
    renderBoard();
    expect(screen.getByText(/No booking-form visits recorded yet/)).toBeTruthy();
  });

  it("keeps only the last year of a longer range", () => {
    state.data = response([]);
    render(
      <MemoryRouter>
        <FunnelBoard range={{ from: "2024-01-01", to: "2026-11-30" }} compare={null} />
      </MemoryRouter>
    );
    expect(state.queries.at(-1)).toContain("from=2025-11-30");
    expect(screen.getByText(/at most a year/)).toBeTruthy();
  });
});
