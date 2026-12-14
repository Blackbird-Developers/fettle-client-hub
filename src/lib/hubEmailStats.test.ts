import { describe, expect, it } from "vitest";
import { EMPTY_STATS, percent, periodRange, statsByType, sumStats, toStats } from "./hubEmailStats";

describe("periodRange", () => {
  it("covers whole days up to the end of today", () => {
    const now = new Date(2026, 11, 14, 15, 30);
    const { from, to } = periodRange("7d", now);
    expect(new Date(to)).toEqual(new Date(2026, 11, 15, 0, 0));
    expect(new Date(from)).toEqual(new Date(2026, 11, 8, 0, 0));
  });

  it("is the same all day, so the figures can be cached", () => {
    expect(periodRange("30d", new Date(2026, 11, 14, 0, 5))).toEqual(periodRange("30d", new Date(2026, 11, 14, 23, 55)));
  });
});

describe("toStats", () => {
  it("turns database counts, which can be strings, into numbers", () => {
    expect(
      toStats({
        email_type: "payment_reminder",
        sent: "12",
        failed: 0,
        delivered: "11",
        opened: 7,
        clicked: "2",
        bounced: 1,
        complained: 0,
        recipients: "10",
        imported: 0,
        last_sent: "2026-12-14T08:30:00Z",
      })
    ).toEqual({
      sent: 12,
      failed: 0,
      delivered: 11,
      opened: 7,
      clicked: 2,
      bounced: 1,
      complained: 0,
      recipients: 10,
      imported: 0,
      lastSent: "2026-12-14T08:30:00Z",
    });
  });
});

describe("sumStats", () => {
  it("adds up counts, keeps the latest send and doesn't add people", () => {
    const rows = statsByType([
      { email_type: "a", sent: 10, failed: 1, delivered: 9, opened: 5, clicked: 1, bounced: 1, complained: 0, recipients: 8, imported: 2, last_sent: "2026-12-10T00:00:00Z" },
      { email_type: "b", sent: 5, failed: 0, delivered: 5, opened: 2, clicked: 0, bounced: 0, complained: 1, recipients: 5, imported: 0, last_sent: "2026-12-12T00:00:00Z" },
    ]);
    expect(sumStats([...rows.values(), EMPTY_STATS])).toEqual({
      sent: 15,
      failed: 1,
      delivered: 14,
      opened: 7,
      clicked: 1,
      bounced: 1,
      complained: 1,
      recipients: 0,
      imported: 2,
      lastSent: "2026-12-12T00:00:00Z",
    });
  });
});

describe("percent", () => {
  it("rounds, keeps one decimal under 10% and says n/a with nothing to divide by", () => {
    expect(percent(61, 100)).toBe("61%");
    expect(percent(1, 40)).toBe("2.5%");
    expect(percent(1, 100)).toBe("1%");
    expect(percent(0, 5)).toBe("0%");
    expect(percent(0, 0)).toBe("n/a");
  });
});
