// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AvailabilityInsightsResponse } from "@/hooks/useAdmin";
import type { DayPoint } from "../../../supabase/functions/admin-availability/logic.ts";
import { AvailabilityInsights } from "./AvailabilityInsights";

const state = vi.hoisted(() => ({ data: undefined as unknown as AvailabilityInsightsResponse | undefined }));

vi.mock("@/hooks/useAdmin", () => ({
  useAvailabilityInsights: () => ({ data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

afterEach(cleanup);

const day = (date: string, over: Partial<DayPoint> = {}): DayPoint => ({
  date,
  openSlots7: 20,
  therapistsWithSlots7: 8,
  therapists: 10,
  bookedNext7: 60,
  fillRate: 75,
  slotViews: 10,
  timePicked: 5,
  noTimes: 1,
  timeHelp: 0,
  funnelBooked: 2,
  pickRate: 50,
  bookingsMade: 4,
  ...over,
});

const base: AvailabilityInsightsResponse = {
  generatedAt: "2026-12-10T08:00:00Z",
  range: { from: "2026-12-09", to: "2026-12-10" },
  service: "all",
  trackingSince: "2026-12-09",
  latest: {
    takenAt: "2026-12-10T05:40:00Z",
    openSlots7: 20,
    openSlots14: 45,
    therapists: 10,
    therapistsWithSlots7: 8,
    fullyBooked14: 2,
    medianDaysToFirst: 1.5,
    failed: 0,
  },
  days: [day("2026-12-09"), day("2026-12-10", { fillRate: 80 })],
  bands: null,
  slots: {
    snapshotDays: 2,
    fromLatestOnly: false,
    supplyTotal: 100,
    demandTotal: 10,
    cells: Array.from({ length: 21 }, (_, i) => ({
      day: Math.floor(i / 3),
      part: (["morning", "afternoon", "evening"] as const)[i % 3]!,
      supply: i % 3 === 0 ? 10 : 2,
      supplyShare: i % 3 === 0 ? 10 : 2,
      demand: i === 5 ? 4 : 0,
      demandShare: i === 5 ? 40 : 0,
      balance: i === 5 ? ("short" as const) : ("balanced" as const),
    })),
    dayTypes: [
      { type: "weekday", part: "morning", supply: 50, supplyShare: 50, demand: 2, demandShare: 20, balance: "plenty" },
      { type: "weekday", part: "afternoon", supply: 10, supplyShare: 10, demand: 1, demandShare: 10, balance: "balanced" },
      { type: "weekday", part: "evening", supply: 10, supplyShare: 10, demand: 5, demandShare: 50, balance: "short" },
      { type: "weekend", part: "morning", supply: 20, supplyShare: 20, demand: 1, demandShare: 10, balance: "plenty" },
      { type: "weekend", part: "afternoon", supply: 5, supplyShare: 5, demand: 1, demandShare: 10, balance: "balanced" },
      { type: "weekend", part: "evening", supply: 5, supplyShare: 5, demand: 0, demandShare: 0, balance: "balanced" },
    ],
  },
  therapists: [
    {
      therapistId: "1",
      therapist: "Ann Byrne",
      services: ["individual", "couples"],
      slots7: 0,
      slots14: 0,
      firstSlotAt: null,
      daysFullyBooked: 2,
      snapshotDays: 2,
      avgSlots7: 0,
      slotViews: 6,
      noTimes: 4,
      pickRate: 0,
      bookingsMade: 1,
      flag: "short",
    },
  ],
};

describe("AvailabilityInsights", () => {
  it("shows the latest figures, the band hint, time of day and the therapist table", () => {
    state.data = base;
    render(<AvailabilityInsights />);
    expect(screen.getByText("8 of 10")).toBeTruthy();
    expect(screen.getByText("1.5 days")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.getByText(/needs at least 9 days with a snapshot in the period \(2 so far\)/)).toBeTruthy();
    expect(screen.getByText(/Tuesday evenings \(40% of bookings, 2% of open times\)/)).toBeTruthy();
    // Most booked first: weekday evenings lead.
    expect(screen.getAllByText(/^Weekday (mornings|afternoons|evenings)$/)[0]!.textContent).toBe("Weekday evenings");
    const row = within(screen.getAllByRole("table").at(-1)!).getByText("Ann Byrne").closest("tr")!;
    expect(row.textContent).toContain("Short of times");
    expect(row.textContent).toContain("Individual, Couples");
    expect(row.textContent).toContain("None in 2 months");
  });

  it("explains that history starts with the first snapshot", () => {
    state.data = { ...base, trackingSince: null, latest: null, slots: null, therapists: [], days: [day("2026-12-10", { openSlots7: null, fillRate: null })] };
    render(<AvailabilityInsights />);
    expect(screen.getByText(/the first snapshot hasn't been taken yet/)).toBeTruthy();
  });

  it("shows the bands and the comparison sentence", () => {
    state.data = {
      ...base,
      bands: (["low", "normal", "high"] as const).map((key, i) => ({
        key,
        days: 5,
        minSlots: i * 10,
        maxSlots: i * 10 + 9,
        avgSlots: i * 10 + 4,
        avgFillRate: 90 - i * 10,
        slotViews: 40,
        pickRate: 30 + i * 10,
        noTimesRate: 20 - i * 10,
        helpRate: 5,
        bookingsPerDay: 3 + i,
        funnelBookedPerDay: 1,
      })),
    };
    render(<AvailabilityInsights />);
    expect(screen.getByText(/30% of visitors on Date & time picked a time on low-availability days, against 50% on high days/)).toBeTruthy();
    expect(screen.getByText("0 to 9")).toBeTruthy();
  });
});
