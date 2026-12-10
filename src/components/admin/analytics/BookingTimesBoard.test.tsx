// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demandReport } from "../../../../supabase/functions/admin-analytics/demand.ts";
import type { SessionRow } from "../../../../supabase/functions/admin-analytics/logic.ts";
import type { DemandResponse } from "@/lib/bookingTimes";
import { BookingTimesBoard } from "./BookingTimesBoard";

const state = vi.hoisted(() => ({ data: undefined as DemandResponse | undefined }));
vi.mock("@/hooks/useAdmin", () => ({
  useAdminDemand: () => ({ data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() }),
}));

afterEach(cleanup);

let id = 0;
const session = (at: string): SessionRow => ({
  id: ++id,
  customerKey: `c${id}`,
  at: Date.parse(at),
  createdAt: Date.parse("2026-11-10T09:00:00Z"),
  kind: "therapy",
  bookedByClient: true,
  calendarId: 1,
  canceled: false,
  category: "individual",
  bookingSource: "website",
});

const range = { from: "2026-11-01", to: "2026-11-30" };

describe("BookingTimesBoard", () => {
  it("shows the most booked time, the grid and the weekday / weekend split", () => {
    const demand = demandReport(
      [
        session("2026-11-17T18:00:00Z"), // Tue evening
        session("2026-11-24T18:30:00Z"), // Tue evening
        session("2026-11-18T10:00:00Z"), // Wed morning
        session("2026-11-21T10:00:00Z"), // Sat morning
      ],
      { range, category: "all", who: "all" }
    );
    state.data = { generatedAt: "", params: { range, category: "all", who: "all" }, demand };
    render(<BookingTimesBoard range={range} />);

    expect(screen.getAllByText("Tuesday evenings").length).toBeGreaterThan(0);
    expect(screen.getByText("Tuesday")).toBeTruthy(); // busiest day
    expect(screen.getByText(/Most booked: Tuesday evenings \(50%\)/)).toBeTruthy();
    expect(screen.getByRole("table", { name: /Sessions booked by day of the week/ })).toBeTruthy();
    expect(screen.getByText("Weekend mornings")).toBeTruthy();
  });

  it("says when nothing was booked", () => {
    state.data = {
      generatedAt: "",
      params: { range, category: "all", who: "clients" },
      demand: demandReport([], { range, category: "all", who: "clients" }),
    };
    render(<BookingTimesBoard range={range} />);
    expect(screen.getByText(/No sessions were booked in this period/)).toBeTruthy();
  });
});
