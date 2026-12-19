import { describe, expect, it } from "vitest";
import type { SessionRow } from "../admin-analytics/logic.ts";
import type { FunnelSession } from "../admin-analytics/funnel.ts";
import { buildSeries, parseFreeCallBookings } from "./series.ts";
import { valueOn } from "./readout.ts";

const at = (iso: string) => Date.parse(iso);

function session(id: number, key: string, when: string, booked: string | null, extra: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    customerKey: key,
    at: at(when),
    createdAt: booked === null ? null : at(booked),
    kind: "therapy",
    bookedByClient: true,
    calendarId: 1,
    canceled: false,
    category: "individual",
    bookingSource: "website",
    ...extra,
  };
}

function visit(flow: "website" | "hub", when: string, markers: string[], bookingFlow: string | null = null): FunnelSession {
  return {
    startedAt: at(when),
    flow,
    bookingFlow,
    device: "mobile",
    clickTherapist: null,
    therapist: null,
    service: null,
    markers,
    failReasons: [],
    referralSource: null,
    utmSource: null,
  };
}

const base = { from: "2026-12-01", to: "2026-12-05", sessions: [], freeCalls: [], visits: [], payments: [], adDays: [] };

describe("parseFreeCallBookings", () => {
  it("reads when each call was booked and whether it was cancelled", () => {
    expect(
      parseFreeCallBookings([
        [1, "email:a", 1000, 900, false, "Let's Talk", 1, "Care", []],
        [2, "email:b", 1000, null, true, "Let's Talk", 1, "Care", []],
        ["bad"],
        "bad",
      ])
    ).toEqual([
      { createdAt: 900, canceled: false },
      { createdAt: null, canceled: true },
    ]);
    expect(parseFreeCallBookings(null)).toEqual([]);
  });
});

describe("buildSeries", () => {
  it("counts new clients and bookings by the Dublin day the booking was made", () => {
    const s = buildSeries({
      ...base,
      sessions: [
        // Client a: first session booked on the 2nd, second booked on the 3rd.
        session(1, "email:a", "2026-12-10T10:00:00Z", "2026-12-02T09:00:00Z"),
        session(2, "email:a", "2026-12-17T10:00:00Z", "2026-12-03T09:00:00Z"),
        // Client b: booked late on the 3rd UTC... still the 3rd in Dublin in winter.
        session(3, "email:b", "2026-12-12T10:00:00Z", "2026-12-03T23:30:00Z"),
        // Unverified (phone key): a booking, but not a new client.
        session(4, "phone:353", "2026-12-12T10:00:00Z", "2026-12-04T10:00:00Z"),
        // Cancelled: nothing.
        session(5, "email:c", "2026-12-12T10:00:00Z", "2026-12-04T10:00:00Z", { canceled: true }),
        // Booked before the series: sets the first day but isn't in it.
        session(6, "email:d", "2026-11-20T10:00:00Z", "2026-11-15T10:00:00Z"),
      ],
    });
    expect(s.metrics.bookings.values).toEqual([0, 1, 2, 1, 0]);
    expect(s.metrics.new_clients.values).toEqual([0, 1, 1, 0, 0]);
    expect(s.metrics.bookings.since).toBe("2026-11-15");
    expect(s.metrics.new_clients.since).toBe("2026-11-15");
  });

  it("counts free calls by booking day, without cancelled ones", () => {
    const s = buildSeries({
      ...base,
      freeCalls: [
        { createdAt: at("2026-12-01T10:00:00Z"), canceled: false },
        { createdAt: at("2026-12-01T12:00:00Z"), canceled: true },
        { createdAt: null, canceled: false },
        { createdAt: at("2026-12-05T10:00:00Z"), canceled: false },
      ],
    });
    expect(s.metrics.free_calls.values).toEqual([1, 0, 0, 0, 1]);
    expect(s.metrics.free_calls.since).toBe("2026-12-01");
  });

  it("counts form visits opened and booked, website and My Fettle apart", () => {
    const s = buildSeries({
      ...base,
      visits: [
        visit("website", "2026-12-02T10:00:00Z", ["booking_page_view"], "website_profile"),
        visit("website", "2026-12-02T11:00:00Z", ["booking_page_view", "booking_completed"], "website_profile"),
        visit("hub", "2026-12-03T10:00:00Z", ["step:intro"]),
        visit("hub", "2026-12-03T10:00:00Z", ["step:intro", "step:done"]),
      ],
    });
    expect(s.metrics.website_opened.values).toEqual([0, 2, 0, 0, 0]);
    expect(s.metrics.website_booked.values).toEqual([0, 1, 0, 0, 0]);
    expect(s.metrics.website_opened.since).toBe("2026-12-02");
    expect(s.metrics.hub_opened.values[2]).toBe(2);
    expect(s.metrics.hub_booked.values[2]).toBe(1);
    expect(s.metrics.hub_opened.since).toBe("2026-12-03");
  });

  it("adds net revenue in euros and EUR ad spend per day", () => {
    const s = buildSeries({
      ...base,
      payments: [
        { at: at("2026-12-01T10:00:00Z"), email: null, gross: 9500, refunded: 0, fee: 160 },
        { at: at("2026-12-01T11:00:00Z"), email: null, gross: 9500, refunded: 9500, fee: 160 },
      ],
      adDays: [
        { day: "2026-12-02", channel: "google", currency: "EUR", spend: 101.555, impressions: 0, clicks: 0, outboundClicks: null, conversions: 0, conversionValue: null, campaigns: 1 },
        { day: "2026-12-02", channel: "meta", currency: "EUR", spend: 20, impressions: 0, clicks: 0, outboundClicks: null, conversions: 0, conversionValue: null, campaigns: 1 },
        { day: "2026-12-03", channel: "meta", currency: "GBP", spend: 50, impressions: 0, clicks: 0, outboundClicks: null, conversions: 0, conversionValue: null, campaigns: 1 },
      ],
    });
    expect(s.metrics.revenue.values[0]).toBe(91.8);
    expect(s.metrics.ad_spend.values).toEqual([0, 121.56, 0, 0, 0]);
    expect(s.metrics.ad_spend.since).toBe("2026-12-02");
  });

  it("has no first day for a metric with no figures, so it reads as no data", () => {
    const s = buildSeries(base);
    expect(s.metrics.revenue.since).toBeNull();
    expect(valueOn(s, "revenue", "2026-12-02")).toBeNull();
    expect(s.metrics.revenue.values).toHaveLength(5);
  });
});
