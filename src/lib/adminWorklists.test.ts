import { describe, expect, it } from "vitest";
import { adoptionPickerMin, joinsBars } from "./adminWorklists";

describe("adoptionPickerMin", () => {
  it("is the live window until the first account's day is known", () => {
    expect(adoptionPickerMin(null, "2026-12-09", "2026-11-09")).toBe("2026-11-09");
    expect(adoptionPickerMin(undefined, "2026-12-09", "2026-11-09")).toBe("2026-11-09");
  });

  it("reaches back to the first account", () => {
    expect(adoptionPickerMin("2025-12-20", "2026-12-09", "2026-11-09")).toBe("2025-12-20");
  });

  it("never reaches back further than the three years the function accepts", () => {
    expect(adoptionPickerMin("2020-01-01", "2026-12-09", "2026-11-09")).toBe("2023-12-08");
  });

  it("never starts later than the live window", () => {
    expect(adoptionPickerMin("2026-12-01", "2026-12-09", "2026-11-09")).toBe("2026-11-09");
  });
});

describe("joinsBars", () => {
  const joins = {
    firstDay: "2025-12-20",
    total: 4,
    days: [
      { day: "2026-11-02", count: 1 },
      { day: "2026-11-04", count: 3 },
    ],
  };

  it("has a bar for every day of a short period, including empty days", () => {
    const { groupBy, bars } = joinsBars(joins, { from: "2026-11-01", to: "2026-11-05" });
    expect(groupBy).toBe("day");
    expect(bars.map((b) => b.count)).toEqual([0, 1, 0, 3, 0]);
    expect(bars[1]).toMatchObject({ day: "2026-11-02", label: "2 Nov", title: "2 Nov 2026" });
  });

  it("groups a long period by week, with a shorter last bar, and keeps the total", () => {
    const range = { from: "2026-08-01", to: "2026-11-05" }; // 97 days
    const { groupBy, bars } = joinsBars(joins, range);
    expect(groupBy).toBe("week");
    expect(bars).toHaveLength(14);
    expect(bars.reduce((sum, b) => sum + b.count, 0)).toBe(4);
    expect(bars[13]).toMatchObject({ day: "2026-10-31", title: "31 Oct – 5 Nov 2026", count: 4 });
  });
});
