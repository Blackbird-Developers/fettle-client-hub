import { describe, expect, it } from "vitest";
import { addToGrid, dayTypeTotals, emptyGrid, parseGrid, slotIndex, slotOf } from "./timeSlots.ts";

describe("time slots", () => {
  it("places times by Irish day and part of day, across the clock change", () => {
    // Monday 8 Dec 2026, 11:59 Dublin (winter, UTC+0)
    expect(slotOf(Date.parse("2026-12-07T11:59:00Z"))).toEqual({ day: 0, part: "morning" });
    // Saturday 4 Jul 2026, 17:00 Dublin = 16:00 UTC (summer, UTC+1)
    expect(slotOf(Date.parse("2026-07-04T16:00:00Z"))).toEqual({ day: 5, part: "evening" });
    // Sunday 23:30 UTC in summer is already Monday 00:30 in Dublin
    expect(slotOf(Date.parse("2026-07-05T23:30:00Z"))).toEqual({ day: 0, part: "morning" });
    expect(slotOf(Date.parse("2026-12-09T12:00:00Z"))).toEqual({ day: 2, part: "afternoon" });
  });

  it("adds up weekday and weekend totals", () => {
    const grid = emptyGrid();
    addToGrid(grid, Date.parse("2026-12-07T18:00:00Z")); // Mon evening
    addToGrid(grid, Date.parse("2026-12-08T18:00:00Z")); // Tue evening
    addToGrid(grid, Date.parse("2026-12-12T10:00:00Z")); // Sat morning
    expect(grid[slotIndex(0, "evening")]).toBe(1);
    expect(dayTypeTotals(grid)).toEqual({
      weekday: { morning: 0, afternoon: 0, evening: 2 },
      weekend: { morning: 1, afternoon: 0, evening: 0 },
    });
  });

  it("reads a grid back only when it is 21 counts", () => {
    expect(parseGrid(emptyGrid())).toHaveLength(21);
    expect(parseGrid([1, 2])).toBeNull();
    expect(parseGrid(null)).toBeNull();
  });
});

describe("balanceOf", () => {
  it("needs a clear gap, scaled to how fine the slots are", async () => {
    const { balanceOf } = await import("./timeSlots.ts");
    expect(balanceOf(10, 50)).toBe("short");
    expect(balanceOf(50, 20)).toBe("plenty");
    expect(balanceOf(10, 12)).toBe("balanced");
    expect(balanceOf(0.6, 3.2)).toBe("balanced");
    expect(balanceOf(0.6, 3.2, 2)).toBe("short");
    expect(balanceOf(null, 3)).toBeNull();
  });
});
