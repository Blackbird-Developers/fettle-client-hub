import { describe, expect, it } from "vitest";
import type { AcuityCertificate } from "./logic";
import { type TrendAppointment, buildBundleTrends, monthStart } from "./trends";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const SIX = 996385; // 6 Session Bundle
const THREE = 1122832; // 3 Session Bundle

let nextId = 1;
const cert = (over: Partial<AcuityCertificate>): AcuityCertificate => ({
  id: nextId++,
  certificate: `CODE${nextId}`,
  productID: SIX,
  type: "counts",
  expiration: "2027-12-31T00:00:00Z",
  ...over,
});
const session = (code: string, email: string, datetime: string, datetimeCreated?: string): TrendAppointment => ({
  id: nextId++,
  email,
  datetime,
  datetimeCreated,
  type: "Individual Therapy Session 50 min",
  certificate: code,
});

const month = (trends: ReturnType<typeof buildBundleTrends>, m: string) => {
  const found = trends.months.find((row) => row.month === m);
  if (!found) throw new Error(`no ${m}`);
  return found;
};

describe("bundle trends", () => {
  it("covers the last 12 months, ending with the current month as partial", () => {
    const trends = buildBundleTrends([], [], NOW);
    expect(trends.months.map((m) => m.month)).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
    ]);
    expect(trends.months.map((m) => m.partial)).toEqual([...Array(11).fill(false), true]);
    expect(monthStart(NOW, -1)).toBe(Date.parse("2026-11-01T00:00:00Z"));
  });

  it("tracks a bundle through active, utilisation, sessions and stalling", () => {
    const c = cert({ certificate: "SIXA", productID: SIX, remainingCounts: 3, createdDate: "2026-09-05T10:00:00Z", email: "a@x.ie" });
    const appts = [
      session("SIXA", "a@x.ie", "2026-09-10T10:00:00Z"),
      session("SIXA", "a@x.ie", "2026-09-24T10:00:00Z"),
      session("SIXA", "a@x.ie", "2026-10-08T10:00:00Z"),
    ];
    const t = buildBundleTrends([c], appts, NOW);
    expect(month(t, "2026-08")).toMatchObject({ active: 0, members: 0, bought: 0 });
    expect(month(t, "2026-09")).toMatchObject({ active: 1, bought: 1, utilisation: 33, sessions: 2, members: 1, sessionsPerMember: 2, unusedCredits: 4, stalled: 0 });
    // Last session 8 Oct: 23 days before the end of October, so not stalled yet.
    expect(month(t, "2026-10")).toMatchObject({ active: 1, utilisation: 50, sessions: 1, stalled: 0 });
    expect(month(t, "2026-11")).toMatchObject({ active: 1, stalled: 1, sessions: 0, members: 1, sessionsPerMember: 0 });
    expect(month(t, "2026-12")).toMatchObject({ active: 1, stalled: 1 });
  });

  it("counts a bundle as used up in the month its last credit went, and a repeat purchase", () => {
    const first = cert({ certificate: "THR1", productID: THREE, remainingCounts: 0, createdDate: "2026-10-01T09:00:00Z", email: "b@x.ie" });
    const second = cert({ certificate: "THR2", productID: THREE, remainingCounts: 3, createdDate: "2026-11-20T09:00:00Z", email: "b@x.ie" });
    const appts = [
      session("THR1", "b@x.ie", "2026-10-05T10:00:00Z"),
      session("THR1", "b@x.ie", "2026-10-19T10:00:00Z"),
      session("THR1", "b@x.ie", "2026-11-02T10:00:00Z"),
      // Booked on 21 Nov for 15 Dec: the new bundle isn't "not started" at the end of November.
      session("THR2", "b@x.ie", "2026-12-15T10:00:00Z", "2026-11-21T08:00:00Z"),
    ];
    const t = buildBundleTrends([first, second], appts, NOW);
    expect(month(t, "2026-10")).toMatchObject({ active: 1, bought: 1, repeatBought: 0, utilisation: 67, usedUp: 0 });
    expect(month(t, "2026-11")).toMatchObject({ bought: 1, repeatBought: 1, usedUp: 1, active: 1, notStarted: 0, sessions: 1, members: 1 });
  });

  it("counts bundles that expire with credits left, and the credits lost", () => {
    const c = cert({ certificate: "EXP", productID: THREE, remainingCounts: 2, createdDate: "2026-01-10T09:00:00Z", expiration: "2026-11-15T00:00:00Z", email: "c@x.ie" });
    const t = buildBundleTrends([c], [session("EXP", "c@x.ie", "2026-02-01T10:00:00Z")], NOW);
    expect(month(t, "2026-10")).toMatchObject({ active: 1, stalled: 1 });
    expect(month(t, "2026-11")).toMatchObject({ active: 0, expiredWithCredits: 1, creditsLost: 2 });
  });

  it("flags a bundle with nothing used or booked 14+ days after purchase as not started", () => {
    const c = cert({ certificate: "NEW", productID: SIX, remainingCounts: 6, createdDate: "2026-11-01T09:00:00Z", email: "d@x.ie" });
    const t = buildBundleTrends([c], [], NOW);
    expect(month(t, "2026-11")).toMatchObject({ active: 1, notStarted: 1, stalled: 0, utilisation: 0 });
  });

  it("counts credits used with no visible session as used on purchase, without counting them as sessions", () => {
    const c = cert({ certificate: "OLD", productID: THREE, remainingCounts: 1, createdDate: "2026-03-01T09:00:00Z", email: "e@x.ie" });
    const t = buildBundleTrends([c], [], NOW);
    expect(month(t, "2026-02")).toMatchObject({ active: 0 });
    expect(month(t, "2026-03")).toMatchObject({ active: 1, utilisation: 67, sessions: 0, bought: 1 });
  });

  it("falls back to the first coded session for the purchase date, and skips bundles it can't date", () => {
    const dated = cert({ certificate: "NODATE", productID: THREE, remainingCounts: 2, email: "f@x.ie" });
    const undated = cert({ certificate: "NOTHING", productID: THREE, remainingCounts: 3, email: "g@x.ie" });
    const t = buildBundleTrends([dated, undated], [session("NODATE", "f@x.ie", "2026-06-03T10:00:00Z")], NOW);
    expect(t.undated).toBe(1);
    expect(month(t, "2026-06")).toMatchObject({ bought: 1, sessions: 1 });
  });

  it("ignores cancelled sessions and non-bundle certificates", () => {
    const c = cert({ certificate: "CAN", productID: SIX, remainingCounts: 6, createdDate: "2026-11-25T09:00:00Z", email: "h@x.ie" });
    const coupon = cert({ certificate: "COUPON", productID: null, type: "value", remainingValue: 50, createdDate: "2026-11-01T09:00:00Z" });
    const cancelled = { ...session("CAN", "h@x.ie", "2026-11-28T10:00:00Z"), canceled: true };
    const t = buildBundleTrends([c, coupon], [cancelled], NOW);
    expect(month(t, "2026-11")).toMatchObject({ active: 1, bought: 1, sessions: 0 });
  });
});
