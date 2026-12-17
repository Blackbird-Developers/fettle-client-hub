import { describe, expect, it } from "vitest";
import {
  type AnalyticsCustomer,
  analyticsQuery,
  boardSettingsToSearch,
  customerHref,
  customersCsv,
  customersQuery,
  dashedPoints,
  formatCountChange,
  formatPoints,
  isPartialPeriod,
  pointsChange,
  presetRange,
  progressionChartRows,
  readBoardSettings,
  withSharedDates,
} from "./adminAnalytics";
import { type ProgressionPoint, periodEnd } from "../../supabase/functions/admin-analytics/logic.ts";

const TODAY = "2026-10-28";

describe("presetRange", () => {
  it("covers the expected dates up to today", () => {
    expect(presetRange("last7", TODAY)).toEqual({ from: "2026-10-22", to: TODAY });
    expect(presetRange("lastMonth", TODAY)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(presetRange("quarterToDate", TODAY)).toEqual({ from: "2026-10-01", to: TODAY });
    expect(presetRange("custom", TODAY)).toBeNull();
  });

  it("goes back three calendar months", () => {
    expect(presetRange("last3Months", "2027-01-15")).toEqual({ from: "2026-10-15", to: "2027-01-15" });
    expect(presetRange("last3Months", "2027-05-31")).toEqual({ from: "2027-02-28", to: "2027-05-31" });
  });

  it("starts no earlier than the tracking start", () => {
    expect(presetRange("thisYear", TODAY)).toEqual({ from: "2026-07-29", to: TODAY });
    expect(presetRange("last12Months", TODAY)).toEqual({ from: "2026-07-29", to: TODAY });
    expect(presetRange("thisYear", "2027-03-01")).toEqual({ from: "2027-01-01", to: "2027-03-01" });
    expect(presetRange("lastYear", TODAY)).toBeNull();
  });
});

describe("board settings in the URL", () => {
  it("defaults to the Progression tab and the last 3 months by week", () => {
    const settings = readBoardSettings(new URLSearchParams(), TODAY);
    expect(settings).toMatchObject({
      board: "progression",
      preset: "last3Months",
      range: { from: "2026-07-29", to: TODAY },
      groupBy: "week",
      groupByChosen: false,
      compare: { preset: "previous", range: { from: "2026-04-28", to: "2026-07-28" } },
      windowDays: 30,
      basis: "session",
    });
    expect(boardSettingsToSearch(settings).toString()).toBe("");
  });

  it("round-trips a shared link", () => {
    const search = new URLSearchParams(
      "board=customers&range=custom&from=2026-08-01&to=2026-09-30&group=week&compare=year&window=60&basis=booking&type=couples&calendar=42"
    );
    const settings = readBoardSettings(search, TODAY);
    expect(settings).toMatchObject({
      board: "customers",
      preset: "custom",
      range: { from: "2026-08-01", to: "2026-09-30" },
      groupBy: "week",
      groupByChosen: true,
      compare: { preset: "previousYear", range: { from: "2025-08-01", to: "2025-09-30" } },
      windowDays: 60,
      basis: "booking",
      filters: { category: "couples", calendarId: 42 },
    });
    expect(Object.fromEntries(boardSettingsToSearch(settings))).toEqual(Object.fromEntries(search));
    expect(analyticsQuery(settings)).toBe(
      "from=2026-08-01&to=2026-09-30&group=week&compare=year&window=60&basis=booking&type=couples&calendar=42"
    );
  });

  it("keeps every comparison in the link, and sends picker-only ones as custom dates", () => {
    const weekday = readBoardSettings(new URLSearchParams("range=last30&compare=previousWeekday"), TODAY);
    expect(weekday.compare).toEqual({ preset: "previousWeekday", range: { from: "2026-09-01", to: "2026-09-30" } });
    expect(boardSettingsToSearch(weekday).toString()).toBe("range=last30&compare=previousWeekday");
    expect(analyticsQuery(weekday)).toContain("compare=custom&cfrom=2026-09-01&cto=2026-09-30");

    const custom = new URLSearchParams("range=last7&compare=custom&cfrom=2026-01-05&cto=2026-01-11");
    const customSettings = readBoardSettings(custom, TODAY);
    expect(customSettings.compare).toEqual({ preset: "custom", range: { from: "2026-01-05", to: "2026-01-11" } });
    expect(boardSettingsToSearch(customSettings).toString()).toBe(custom.toString());

    const off = readBoardSettings(new URLSearchParams("compare=off"), TODAY);
    expect(off.compare).toBeNull();
    expect(boardSettingsToSearch(off).toString()).toBe("compare=off");
    expect(analyticsQuery(off)).toContain("compare=previous");

    // A custom comparison with bad dates falls back to the previous period.
    expect(readBoardSettings(new URLSearchParams("compare=custom&cfrom=nope"), TODAY).compare?.preset).toBe("previous");
  });

  it("opens links made before the shared picker", () => {
    expect(readBoardSettings(new URLSearchParams("range=thisQuarter"), TODAY)).toMatchObject({
      preset: "quarterToDate",
      range: { from: "2026-10-01", to: TODAY },
    });
    expect(readBoardSettings(new URLSearchParams("range=last12Months"), TODAY).range).toEqual({ from: "2026-07-29", to: TODAY });
  });

  it("keeps the lapsed-client view in the link and the queries", () => {
    const settings = readBoardSettings(new URLSearchParams("returning=lapsed"), TODAY);
    expect(settings.returning).toBe("lapsed");
    expect(boardSettingsToSearch(settings).toString()).toBe("returning=lapsed");
    expect(analyticsQuery(settings)).toContain("returning=lapsed");
    expect(customersQuery("returning", settings.range, "session", settings.filters, "lapsed")).toContain(
      "returning=lapsed"
    );
    expect(readBoardSettings(new URLSearchParams(), TODAY).returning).toBe("all");
  });

  it("moves a custom start before the tracking start up to it", () => {
    const settings = readBoardSettings(new URLSearchParams("range=custom&from=2026-01-01&to=2026-09-30"), TODAY);
    expect(settings.range).toEqual({ from: "2026-07-29", to: "2026-09-30" });
  });

  it("groups long ranges by month unless a grouping was picked", () => {
    expect(readBoardSettings(new URLSearchParams("range=custom&from=2026-08-01&to=2026-12-31"), TODAY).groupBy).toBe(
      "month"
    );
  });

  it("ignores invalid values", () => {
    const settings = readBoardSettings(
      new URLSearchParams(
        "board=nope&range=custom&from=2026-06-30&to=2026-01-01&window=45&basis=nope&type=family&calendar="
      ),
      TODAY
    );
    expect(settings).toMatchObject({
      board: "progression",
      preset: "last3Months",
      windowDays: 30,
      basis: "session",
      filters: { category: null, calendarId: null },
    });
  });
});

describe("the report pages' shared dates", () => {
  const shared = {
    preset: "custom" as const,
    range: { from: "2026-10-01", to: "2026-10-20" },
    compare: { preset: "previousYear" as const, range: { from: "2025-10-01", to: "2025-10-20" } },
  };

  it("fills them in when the URL has no dates", () => {
    const settings = readBoardSettings(withSharedDates(new URLSearchParams("board=funnel"), shared), TODAY);
    expect(settings).toMatchObject({ board: "funnel", preset: "custom", range: shared.range, compare: shared.compare });
  });

  it("keeps a shared comparison switched off", () => {
    const settings = readBoardSettings(withSharedDates(new URLSearchParams(), { ...shared, compare: null }), TODAY);
    expect(settings.compare).toBeNull();
  });

  it("lets dates in the URL (a shared link) win", () => {
    const search = new URLSearchParams("range=last7");
    expect(withSharedDates(search, shared)).toBe(search);
    expect(readBoardSettings(withSharedDates(search, shared), TODAY).preset).toBe("last7");
  });

  it("leaves the URL alone with nothing shared", () => {
    const search = new URLSearchParams("board=funnel");
    expect(withSharedDates(search, null)).toBe(search);
  });
});

describe("formatting", () => {
  it("shows percentage-point and count changes", () => {
    expect(pointsChange(0.65, 0.608)).toBe(4.2);
    expect(pointsChange(null, 0.5)).toBeNull();
    expect(formatPoints(4.2)).toBe("+4.2 pts");
    expect(formatPoints(-1)).toBe("−1.0 pts");
    expect(formatCountChange(45, 40)).toBe("+5 (+13%)");
    expect(formatCountChange(3, 0)).toBe("+3");
  });
});

describe("progressionChartRows", () => {
  const point = (key: string, rate: number, final: boolean, from = key): ProgressionPoint => ({
    period: { key, from, to: periodEnd(key, "month") },
    stages: [1, 2, 3, 4].map((stage) => ({
      stage: stage as 1,
      cohort: 10,
      progressed: rate * 10,
      rate,
      medianDays: null,
    })),
    final,
    finalOn: key,
  });

  it("draws final periods solid and maturing ones dashed, joined at the last final point", () => {
    const rows = progressionChartRows(
      [point("2026-08-01", 0.5, true), point("2026-09-01", 0.6, true), point("2026-10-01", 0.3, false)],
      "month"
    );
    expect(rows.map((r) => [r.s1, r.s1Maturing])).toEqual([
      [50, null],
      [60, 60],
      [null, 30],
    ]);
  });

  it("draws a partial first period dashed, joined to the first whole one", () => {
    const rows = progressionChartRows(
      [point("2026-08-01", 1, true, "2026-08-30"), point("2026-09-01", 0.6, true), point("2026-10-01", 0.5, true)],
      "month"
    );
    expect(rows.map((r) => [r.s1, r.s1Maturing, r.partial])).toEqual([
      [null, 100, true],
      [60, 60, false],
      [50, null, false],
    ]);
  });
});

describe("isPartialPeriod", () => {
  it("spots a week or month cut off by the range", () => {
    expect(isPartialPeriod({ key: "2026-07-27", from: "2026-07-31", to: "2026-08-02" }, "week")).toBe(true);
    expect(isPartialPeriod({ key: "2026-10-26", from: "2026-10-26", to: "2026-10-28" }, "week")).toBe(true);
    expect(isPartialPeriod({ key: "2026-08-03", from: "2026-08-03", to: "2026-08-09" }, "week")).toBe(false);
    expect(isPartialPeriod({ key: "2026-09-01", from: "2026-09-01", to: "2026-09-30" }, "month")).toBe(false);
  });
});

describe("dashedPoints", () => {
  it("covers faded points and their neighbours", () => {
    expect(dashedPoints([true, false, false, false, true])).toEqual([true, true, false, true, true]);
    expect(dashedPoints([false, false])).toEqual([false, false]);
  });
});

describe("customer lists", () => {
  const customer: AnalyticsCustomer = {
    customerKey: "email:aoife@example.com",
    name: "Aoife, Byrne",
    email: "aoife@example.com",
    phone: "+353 87 123 4567",
    firstSessionAt: "2026-10-05T23:30:00.000Z",
    sessionAt: null,
    sessionType: '=HYPERLINK("x")',
    bookedBy: null,
    portalAccount: false,
    progressionFrom: 1,
  };

  it("links to the Progression page searched for the customer", () => {
    expect(customerHref(customer)).toBe("/admin/progression/1-2?q=aoife%40example.com");
    expect(customerHref({ ...customer, progressionFrom: null })).toBeNull();
  });

  it("exports CSV with Dublin dates, quoting, and formulas defused", () => {
    const [header, row] = customersCsv([customer]).split("\r\n");
    expect(header).toBe("Name,Email,Phone,First session,Session in range,Session type,Booked by,Hub account");
    expect(row).toBe(
      `"Aoife, Byrne",aoife@example.com,'+353 87 123 4567,2026-10-06,,"'=HYPERLINK(""x"")",Not checked yet,No`
    );
  });
});
