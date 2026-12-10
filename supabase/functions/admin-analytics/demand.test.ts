import { describe, expect, it } from "vitest";
import { dayTypeCounts, demandReport, parseDemandParams } from "./demand.ts";
import type { SessionRow } from "./logic.ts";

let id = 0;
const session = (at: string, over: Partial<SessionRow> = {}): SessionRow => ({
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
  ...over,
});

const range = { from: "2026-11-01", to: "2026-11-30" };

describe("booking demand", () => {
  it("counts bookings made in the period by when they take place", () => {
    const report = demandReport(
      [
        session("2026-11-16T18:00:00Z"), // Mon evening
        session("2026-11-17T18:30:00Z"), // Tue evening
        session("2026-11-21T10:00:00Z"), // Sat morning
        session("2026-11-18T09:00:00Z", { canceled: true }),
        session("2026-11-18T09:00:00Z", { kind: "intro" }),
        session("2026-11-18T09:00:00Z", { createdAt: Date.parse("2026-10-20T09:00:00Z") }), // made before
        session("2026-11-18T09:00:00Z", { createdAt: null }), // no booking date
      ],
      { range, category: "all", who: "all" }
    );
    expect(report.total).toBe(3);
    expect(report.undated).toBe(1);
    expect(report.byPart.find((p) => p.part === "evening")).toEqual({ part: "evening", bookings: 2, share: 66.7 });
    expect(report.weekendShare).toBe(33.3);
    const weekdayEvenings = report.dayTypes.find((d) => d.type === "weekday" && d.part === "evening")!;
    expect(weekdayEvenings.bookings).toBe(2);
    expect(weekdayEvenings.perDay).toBe(0.1); // 2 over 21 weekdays
  });

  it("filters by service and by who booked", () => {
    const rows = [
      session("2026-11-16T18:00:00Z"),
      session("2026-11-16T18:00:00Z", { category: "couples" }),
      session("2026-11-16T18:00:00Z", { bookedByClient: false }),
    ];
    expect(demandReport(rows, { range, category: "couples", who: "all" }).total).toBe(1);
    expect(demandReport(rows, { range, category: "all", who: "clients" }).total).toBe(2);
  });

  it("counts weekdays and weekend days", () => {
    expect(dayTypeCounts(range)).toEqual({ weekday: 21, weekend: 9 });
  });

  it("checks the query", () => {
    const ok = parseDemandParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&category=youth&who=clients"));
    expect(ok).toEqual({ range, category: "youth", who: "clients" });
    expect(parseDemandParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&who=staff"))).toBe("who must be all or clients");
  });
});
