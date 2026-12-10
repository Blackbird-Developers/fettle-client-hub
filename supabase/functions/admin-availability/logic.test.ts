import { describe, expect, it } from "vitest";
import type { TherapistRow } from "../_shared/therapists";
import { emptyGrid, slotIndex } from "../_shared/timeSlots";
import type { SessionRow } from "../admin-analytics/logic";
import type { FunnelSession } from "../admin-analytics/funnel";
import {
  type SlotSource,
  type SnapshotRow,
  availabilityReport,
  availabilitySources,
  datesToFetch,
  monthsToSearch,
  parseAvailabilityParams,
  searchDone,
  partOfDay,
  summariseSlots,
} from "./logic";

// 10 Dec 2026 (a Thursday), 06:00 Dublin = 06:00 UTC in winter.
const TAKEN = Date.parse("2026-12-10T06:00:00Z");

const source = (over: Partial<SlotSource> = {}): SlotSource => ({
  therapistId: "1",
  therapist: "Ann Byrne",
  service: "individual",
  typeId: "100",
  calendarId: 11,
  ...over,
});

describe("availabilitySources", () => {
  const row = (over: Partial<TherapistRow>): TherapistRow => ({
    id: 1,
    name: "Ann Byrne",
    status: "active",
    calendarid: 11,
    appointmentidindividual: 100,
    ...over,
  });
  const publicIds = new Set(["100", "200", "300", "400"]);

  it("lists each bookable therapist per service they offer", () => {
    const sources = availabilitySources(
      [
        row({ appointmentidcouples: 200, tags: ["Couples"] }),
        row({ id: 2, name: "Bob Ryan", calendarid: 12, appointmentidindividual: 300, status: "inactive" }),
        row({ id: 3, name: "Cara Doyle", calendarid: 13, isPsychologist: "yes", depressionAssessment: 400 }),
        row({ id: 4, name: "Ana Moore", calendarid: 14 }), // not accepting
      ],
      publicIds
    );
    expect(sources.map((s) => `${s.therapist}:${s.service}`)).toEqual([
      "Ann Byrne:couples",
      "Ann Byrne:individual",
      "Cara Doyle:psychologist",
    ]);
  });
});

describe("summariseSlots", () => {
  it("counts open times in the next 7 and 14 days, by time of day, with the first open time", () => {
    const times = [
      "2026-12-10T06:10:00Z", // under 30 minutes away: not bookable
      "2026-12-10T10:00:00Z",
      "2026-12-10T14:00:00Z",
      "2026-12-12T18:00:00Z",
      "2026-12-16T09:00:00Z", // day 7 (16th): still in the 7 days
      "2026-12-17T09:00:00Z", // day 8
      "2026-12-23T19:00:00Z", // day 14
      "2026-12-24T09:00:00Z", // beyond 14 days
    ];
    const row = summariseSlots(source(), times, TAKEN);
    expect(row).toMatchObject({
      taken_on: "2026-12-10",
      slots_7d: 4,
      slots_14d: 6,
      days_open_14d: 5,
      morning_14d: 3,
      afternoon_14d: 1,
      evening_14d: 2,
      first_slot_at: "2026-12-10T10:00:00.000Z",
      error: null,
    });
    // 10 Dec is a Thursday (day 3); Wednesday is day 2, Saturday day 5.
    const grid = row.slots_by_time_14d!;
    expect(grid[slotIndex(3, "morning")]).toBe(2);
    expect(grid[slotIndex(3, "afternoon")]).toBe(1);
    expect(grid[slotIndex(2, "morning")]).toBe(1);
    expect(grid[slotIndex(2, "evening")]).toBe(1);
    expect(grid[slotIndex(5, "evening")]).toBe(1);
    expect(grid.reduce((a, b) => a + b, 0)).toBe(6);
  });

  it("applies the psychologist rules: 3 days' notice, weekdays only", () => {
    const row = summariseSlots(
      source({ service: "psychologist" }),
      ["2026-12-11T10:00:00Z", "2026-12-12T10:00:00Z", "2026-12-14T10:00:00Z"],
      TAKEN
    );
    expect(row.slots_14d).toBe(1);
    expect(row.first_slot_at).toBe("2026-12-14T10:00:00.000Z");
  });

  it("uses Dublin time for the part of day", () => {
    expect(partOfDay(Date.parse("2026-07-01T11:30:00Z"))).toBe("afternoon"); // 12:30 IST
    expect(partOfDay(Date.parse("2026-12-01T11:30:00Z"))).toBe("morning");
  });
});

describe("what to fetch", () => {
  it("fetches every day within 14 days plus the next listed day", () => {
    expect(datesToFetch(["2026-12-30", "2026-12-11", "2026-12-09", "2027-01-05"], "2026-12-10")).toEqual([
      "2026-12-11",
      "2026-12-30",
    ]);
  });
  it("stops asking for months once a day past the two weeks is listed", () => {
    expect(searchDone(["2026-12-11"], "2026-12-10")).toBe(false);
    expect(searchDone(["2026-12-11", "2026-12-24"], "2026-12-10")).toBe(true);
  });
  it("covers about two months of months", () => {
    expect(monthsToSearch("2026-12-10")).toEqual(["2026-12", "2027-01", "2027-02"]);
  });
});

describe("parseAvailabilityParams", () => {
  it("checks dates and service", () => {
    expect(parseAvailabilityParams(new URLSearchParams("from=2026-12-01&to=2026-12-10&service=couples"))).toEqual({
      range: { from: "2026-12-01", to: "2026-12-10" },
      service: "couples",
    });
    expect(typeof parseAvailabilityParams(new URLSearchParams("from=2026-12-10&to=2026-12-01"))).toBe("string");
    expect(typeof parseAvailabilityParams(new URLSearchParams("from=2026-12-01&to=2026-12-10&service=x"))).toBe("string");
  });
});

// ---------------------------------------------------------------------------

const snap = (day: string, therapistId: string, over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  taken_at: `${day}T06:00:00.000Z`,
  taken_on: day,
  therapist_id: therapistId,
  therapist: therapistId === "1" ? "Ann Byrne" : "Bob Ryan",
  service: "individual",
  calendar_id: therapistId === "1" ? 11 : 12,
  slots_7d: 5,
  slots_14d: 10,
  days_open_14d: 5,
  morning_14d: 4,
  afternoon_14d: 4,
  evening_14d: 2,
  slots_by_time_14d: null,
  first_slot_at: `${day}T10:00:00.000Z`,
  error: null,
  ...over,
});

const visit = (at: string, markers: string[], over: Partial<FunnelSession> = {}): FunnelSession => ({
  startedAt: Date.parse(at),
  flow: "website",
  bookingFlow: null,
  device: "mobile",
  clickTherapist: null,
  therapist: "Ann Byrne",
  service: "individual",
  markers: ["booking_page_view", ...markers],
  failReasons: [],
  referralSource: null,
  utmSource: null,
  ...over,
});

let sid = 1;
const session = (at: string, createdAt: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id: sid++,
  customerKey: `email:${sid}@x.ie`,
  at: Date.parse(at),
  createdAt: Date.parse(createdAt),
  kind: "therapy",
  bookedByClient: true,
  calendarId: 11,
  canceled: false,
  category: "individual",
  bookingSource: "website",
  ...over,
});

describe("availabilityReport", () => {
  const range = { from: "2026-12-01", to: "2026-12-03" };

  it("lines up supply, fill rate, the funnel and bookings by day", () => {
    const snapshots = [
      snap("2026-12-01", "1", { slots_7d: 2 }),
      snap("2026-12-01", "2", { slots_7d: 0, slots_14d: 0, first_slot_at: null }),
      // An earlier run the same day is ignored.
      { ...snap("2026-12-01", "1", { slots_7d: 99 }), taken_at: "2026-12-01T05:00:00.000Z" },
      snap("2026-12-02", "1", { slots_7d: 8 }),
      snap("2026-12-02", "2", { slots_7d: 4 }),
    ];
    const funnel = [
      visit("2026-12-01T09:00:00Z", ["step:slot", "booking_no_availability", "booking_time_help_opened"], { therapist: "Bob Ryan" }),
      visit("2026-12-01T10:00:00Z", ["step:slot", "booking_time_selected"]),
      visit("2026-12-01T11:00:00Z", ["step:intro"]), // never reached Date & time
      visit("2026-12-02T10:00:00Z", ["step:slot", "step:details", "step:pay", "booking_completed"]),
    ];
    const sessions = [
      session("2026-12-03T10:00:00Z", "2026-11-20T10:00:00Z"), // booked before: counts in the fill rate
      session("2026-12-04T10:00:00Z", "2026-12-01T12:00:00Z"), // made on the 1st, after the snapshot
      session("2026-12-05T10:00:00Z", "2026-12-01T13:00:00Z", { canceled: true }),
      session("2026-12-05T10:00:00Z", "2026-12-02T13:00:00Z", { calendarId: 99 }), // not a calendar in view
    ];
    const r = availabilityReport(snapshots, funnel, sessions, { range, service: "all" });

    expect(r.trackingSince).toBe("2026-12-01");
    expect(r.days[0]).toMatchObject({
      date: "2026-12-01",
      openSlots7: 2,
      therapists: 2,
      therapistsWithSlots7: 1,
      bookedNext7: 1,
      fillRate: 33.3,
      slotViews: 2,
      timePicked: 1,
      noTimes: 1,
      timeHelp: 1,
      pickRate: 50,
      bookingsMade: 1,
    });
    expect(r.days[1]).toMatchObject({ openSlots7: 12, funnelBooked: 1, bookingsMade: 0 });
    expect(r.days[2]).toMatchObject({ openSlots7: null, fillRate: null });
    expect(r.latest).toMatchObject({ openSlots7: 12, therapists: 2, therapistsWithSlots7: 2, fullyBooked14: 0, failed: 0 });
    expect(r.bands).toBeNull();

    const bob = r.therapists.find((t) => t.therapist === "Bob Ryan")!;
    expect(bob).toMatchObject({ daysFullyBooked: 1, snapshotDays: 2, slotViews: 1, noTimes: 1, avgSlots7: 2 });
  });

  it("counts a therapist once across services, with their best-supplied service", () => {
    const snapshots = [
      snap("2026-12-01", "1", { slots_7d: 3, slots_14d: 6 }),
      snap("2026-12-01", "1", { service: "couples", slots_7d: 2, slots_14d: 8 }),
    ];
    const all = availabilityReport(snapshots, [], [], { range, service: "all" });
    expect(all.days[0]!.openSlots7).toBe(2);
    expect(all.therapists[0]!.services).toEqual(["individual", "couples"]);
    const couples = availabilityReport(snapshots, [], [], { range, service: "couples" });
    expect(couples.days[0]!.openSlots7).toBe(2);
    const individual = availabilityReport(snapshots, [], [], { range, service: "individual" });
    expect(individual.days[0]!.openSlots7).toBe(3);
  });

  it("splits snapshot days into low, normal and high thirds with the funnel per band", () => {
    const days = Array.from({ length: 9 }, (_, i) => `2026-11-${String(10 + i).padStart(2, "0")}`);
    const snapshots = days.map((d, i) => snap(d, "1", { slots_7d: (i + 1) * 2 }));
    // Low-supply days: visitors see no times; high-supply days: they pick one.
    const funnel = days.flatMap((d, i) =>
      i < 3
        ? [visit(`${d}T10:00:00Z`, ["step:slot", "booking_no_availability"])]
        : [visit(`${d}T10:00:00Z`, ["step:slot", "booking_time_selected"])]
    );
    const r = availabilityReport(snapshots, funnel, [], { range: { from: days[0]!, to: days[8]! }, service: "all" });
    expect(r.bands!.map((b) => [b.key, b.days, b.minSlots, b.maxSlots, b.noTimesRate, b.pickRate])).toEqual([
      ["low", 3, 2, 6, 100, 0],
      ["normal", 3, 8, 12, 0, 100],
      ["high", 3, 14, 18, 0, 100],
    ]);
  });

  it("flags therapists short of times and with spare capacity, and compares time of day", () => {
    const snapshots = [
      snap("2026-12-03", "1", { slots_7d: 0, slots_14d: 0, morning_14d: 0, afternoon_14d: 0, evening_14d: 0, first_slot_at: null }),
      snap("2026-12-03", "2", {
        slots_7d: 12,
        slots_14d: 20,
        morning_14d: 15,
        afternoon_14d: 5,
        evening_14d: 0,
        slots_by_time_14d: (() => {
          const g = emptyGrid();
          g[slotIndex(1, "morning")] = 15;
          g[slotIndex(1, "afternoon")] = 5;
          return g;
        })(),
      }),
    ];
    const sessions = [
      session("2026-12-08T19:00:00Z", "2026-12-02T10:00:00Z"),
      session("2026-12-09T19:00:00Z", "2026-12-02T10:00:00Z"),
      session("2026-12-09T09:00:00Z", "2026-12-02T10:00:00Z", { calendarId: 12 }),
    ];
    const r = availabilityReport(snapshots, [], sessions, { range, service: "all" });
    expect(r.therapists.map((t) => [t.therapist, t.flag, t.bookingsMade])).toEqual([
      ["Ann Byrne", "short", 2],
      ["Bob Ryan", "spare", 1],
    ]);
    expect(r.latest!.fullyBooked14).toBe(1);
    const slots = r.slots!;
    expect(slots.snapshotDays).toBe(1);
    expect(slots.fromLatestOnly).toBe(false);
    expect(slots.dayTypes.filter((d) => d.type === "weekday")).toEqual([
      { type: "weekday", part: "morning", supply: 15, supplyShare: 75, demand: 1, demandShare: 33.3, balance: "plenty" },
      { type: "weekday", part: "afternoon", supply: 5, supplyShare: 25, demand: 0, demandShare: 0, balance: "plenty" },
      { type: "weekday", part: "evening", supply: 0, supplyShare: 0, demand: 2, demandShare: 66.7, balance: "short" },
    ]);
    // Tuesday 8 Dec evening: one booking, no open times.
    expect(slots.cells[slotIndex(1, "evening")]).toMatchObject({ demand: 1, supply: 0, balance: "short" });
  });

  it("has no slot comparison until a snapshot records open times by slot", () => {
    const r = availabilityReport([snap("2026-12-03", "1")], [], [], { range, service: "all" });
    expect(r.slots).toBeNull();
  });

  it("leaves out failed rows", () => {
    const r = availabilityReport(
      [snap("2026-12-01", "1", { error: "Acuity API error: 500", slots_7d: 0 }), snap("2026-12-01", "2")],
      [],
      [],
      { range, service: "all" }
    );
    expect(r.days[0]!.openSlots7).toBe(5);
    expect(r.latest!.failed).toBe(1);
  });
});
