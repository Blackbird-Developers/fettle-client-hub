import { describe, expect, it } from "vitest";
import {
  type Booking,
  type ServiceKey,
  bookingService,
  type Engagement,
  NO_BOOKINGS,
  countBookedAfter,
  parseEngagement,
  buildCampaignRows,
  buildFlowRows,
  formatRate,
  klaviyoErrorMessage,
  parseTimeframe,
  reportBody,
  sumStats,
  type ReportRow,
} from "./logic";

const row = (groupings: Record<string, string>, statistics: Record<string, number>): ReportRow => ({
  groupings,
  statistics,
});

describe("parseTimeframe", () => {
  it("accepts the listed periods and falls back to 30 days", () => {
    expect(parseTimeframe("last_7_days")).toBe("last_7_days");
    expect(parseTimeframe("last_12_months")).toBe("last_12_months");
    expect(parseTimeframe("forever")).toBe("last_30_days");
    expect(parseTimeframe(null)).toBe("last_30_days");
  });
});

describe("reportBody", () => {
  it("asks for email only, grouped down to each email, with the conversion metric", () => {
    const body = reportBody("flow", "last_90_days", "ABC123");
    expect(body.data.type).toBe("flow-values-report");
    expect(body.data.attributes.timeframe).toEqual({ key: "last_90_days" });
    expect(body.data.attributes.conversion_metric_id).toBe("ABC123");
    expect(body.data.attributes.group_by).toContain("flow_message_name");
    expect(body.data.attributes.filter).toBe('equals(send_channel,"email")');
    expect(reportBody("campaign", "last_7_days", "X").data.type).toBe("campaign-values-report");
  });
});

describe("sumStats", () => {
  it("adds counts and works the rates out from the totals", () => {
    const stats = sumStats([
      row({}, { recipients: 100, delivered: 90, opens_unique: 45, clicks_unique: 9, unsubscribes: 1, bounced: 10, conversion_uniques: 3 }),
      row({}, { recipients: 10, delivered: 10, opens_unique: 5, clicks_unique: 1, unsubscribes: 0, bounced: 0, conversion_uniques: 2 }),
    ]);
    expect(stats.recipients).toBe(110);
    expect(stats.delivered).toBe(100);
    expect(stats.openRate).toBeCloseTo(0.5);
    expect(stats.clickRate).toBeCloseTo(0.1);
    expect(stats.unsubscribeRate).toBeCloseTo(0.01);
    expect(stats.conversionRate).toBeCloseTo(0.05);
    expect(stats.bounceRate).toBeCloseTo(10 / 110);
  });

  it("gives no rate when nothing was sent, and ignores missing numbers", () => {
    const stats = sumStats([{ groupings: {}, statistics: { recipients: null, delivered: undefined } }]);
    expect(stats.recipients).toBe(0);
    expect(stats.openRate).toBeNull();
    expect(stats.bounceRate).toBeNull();
    expect(sumStats([]).conversionRate).toBeNull();
  });
});

describe("buildFlowRows", () => {
  const flows = [
    { id: "F1", name: "Plan 1", status: "draft", archived: false },
    { id: "F2", name: "Welcome", status: "live", archived: false },
    { id: "F3", name: "Old flow", status: "draft", archived: true },
  ];
  const report = [
    row({ flow_id: "F2", flow_name: "Welcome", flow_message_id: "M1", flow_message_name: "Email B" }, { recipients: 20, delivered: 20, opens_unique: 10 }),
    row({ flow_id: "F2", flow_name: "Welcome", flow_message_id: "M2", flow_message_name: "Email A" }, { recipients: 30, delivered: 30, opens_unique: 6 }),
    row({ flow_id: "GONE", flow_name: "Removed flow", flow_message_id: "M9", flow_message_name: "Only email" }, { recipients: 5, delivered: 5 }),
  ];

  it("lists every flow, sent ones first, with their emails", () => {
    const rows = buildFlowRows(flows, report);
    expect(rows.map((r) => r.name)).toEqual(["Welcome", "Removed flow", "Plan 1"]);
    expect(rows[0].stats.recipients).toBe(50);
    expect(rows[0].stats.openRate).toBeCloseTo(16 / 50);
    expect(rows[0].emails.map((e) => e.name)).toEqual(["Email A", "Email B"]);
  });

  it("shows drafts with zeros, hides archived flows with no sends, and keeps deleted flows that sent", () => {
    const rows = buildFlowRows(flows, report);
    const draft = rows.find((r) => r.id === "F1")!;
    expect(draft.status).toBe("draft");
    expect(draft.stats.recipients).toBe(0);
    expect(draft.emails).toEqual([]);
    expect(rows.some((r) => r.id === "F3")).toBe(false);
    expect(rows.find((r) => r.id === "GONE")!.status).toBe("unknown");
  });
});

describe("buildFlowRows without Klaviyo's list of flows", () => {
  it("still lists flows that sent, named from the report and taken as live", () => {
    const rows = buildFlowRows(
      [],
      [row({ flow_id: "F2", flow_name: "Welcome", flow_message_id: "M1", flow_message_name: "Email 1" }, { recipients: 20, delivered: 20 })],
      false
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Welcome", status: "live" });
  });
});

describe("buildCampaignRows", () => {
  it("lists campaigns that sent, newest first, with names from Klaviyo", () => {
    const rows = buildCampaignRows(
      [
        { id: "C1", name: "November news", sentAt: "2026-11-05T10:00:00Z" },
        { id: "C2", name: "December news", sentAt: "2026-12-02T10:00:00Z" },
        { id: "C3", name: "Never sent", sentAt: null },
      ],
      [
        row({ campaign_id: "C1", campaign_message_id: "A" }, { recipients: 100, delivered: 100, opens_unique: 40 }),
        row({ campaign_id: "C2", campaign_message_id: "B" }, { recipients: 200, delivered: 190, clicks_unique: 19 }),
        row({ campaign_id: "C9", campaign_message_id: "Z", campaign_message_name: "Mystery" }, { recipients: 1, delivered: 1 }),
      ]
    );
    expect(rows.map((r) => r.name)).toEqual(["December news", "November news", "Mystery"]);
    expect(rows[0].stats.clickRate).toBeCloseTo(0.1);
    expect(rows[1].stats.openRate).toBeCloseTo(0.4);
  });
});

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T10:00:00Z");
const touch = (email: string, days: number, messageId: string, extra: Partial<Engagement> = {}): Engagement => ({
  email,
  at: T0 + days * DAY,
  messageId,
  flowId: null,
  campaignId: null,
  click: false,
  ...extra,
});

const b = (at: number, service: ServiceKey = "individual"): Booking => ({ at, service });

describe("bookingService", () => {
  it("names the service from the hub's kind and category", () => {
    expect(bookingService("intro", null)).toBe("intro");
    expect(bookingService("therapy", "couples")).toBe("couples");
    expect(bookingService("assessment", null)).toBe("assessment");
    expect(bookingService("therapy", null)).toBe("other");
  });
});

describe("parseEngagement", () => {
  const event = (props: Record<string, unknown>) => ({
    attributes: { datetime: "2026-12-01T10:00:00+00:00", event_properties: props },
  });

  it("reads who, when and which email, with the address in lower case", () => {
    expect(
      parseEngagement(event({ "Recipient Email Address": " A@Example.com ", $message: "M1", $flow: "F1" }), true)
    ).toEqual({ email: "a@example.com", at: T0, messageId: "M1", flowId: "F1", campaignId: null, click: true });
  });

  it("leaves out automatic opens and events without an address or email id", () => {
    expect(parseEngagement(event({ "Recipient Email Address": "a@example.com", $message: "M1", machine_open: true }), false)).toBeNull();
    expect(parseEngagement(event({ $message: "M1" }), false)).toBeNull();
    expect(parseEngagement(event({ "Recipient Email Address": "a@example.com" }), false)).toBeNull();
  });
});

describe("countBookedAfter", () => {
  it("counts a person who booked within 5 days of opening, and not one who booked later or before", () => {
    const result = countBookedAfter(
      [touch("a@x.ie", 0, "M1", { flowId: "F1" }), touch("b@x.ie", 0, "M1", { flowId: "F1" }), touch("c@x.ie", 0, "M1", { flowId: "F1" })],
      new Map([
        ["a@x.ie", [b(T0 + 2 * DAY)]],
        ["b@x.ie", [b(T0 + 6 * DAY)]],
        ["c@x.ie", [b(T0 - DAY)]],
      ])
    );
    expect(result.byMessage).toEqual({ M1: { people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} } });
    expect(result.byFlow).toEqual({ F1: { people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} } });
    expect(result.flows).toEqual({ people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} });
    expect(result.campaigns).toEqual(NO_BOOKINGS);
  });

  it("credits a booking to the last email only, so it never counts twice", () => {
    const result = countBookedAfter(
      [touch("a@x.ie", 0, "C1", { campaignId: "K1" }), touch("a@x.ie", 2, "C2", { campaignId: "K2" })],
      new Map([["a@x.ie", [b(T0 + 3 * DAY)]]])
    );
    expect(result.byMessage).toEqual({ C2: { people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} } });
    expect(result.byCampaign).toEqual({ K2: { people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} } });
    expect(result.campaigns).toEqual({ people: 1, afterClick: 0, services: { individual: 1 }, clickServices: {} });
  });

  it("counts only the first booking after an email, with anything booked in the same sitting", () => {
    const result = countBookedAfter(
      [touch("a@x.ie", 0, "M1", { flowId: "F1" })],
      new Map([
        // Two sessions booked together a day later, then another two days after that.
        ["a@x.ie", [b(T0 + 3 * DAY, "youth"), b(T0 + DAY), b(T0 + DAY + 10 * 60 * 1000, "couples")]],
      ])
    );
    expect(result.byMessage).toEqual({ M1: { people: 1, afterClick: 0, services: { individual: 1, couples: 1 }, clickServices: {} } });
    expect(result.flows.services).toEqual({ individual: 1, couples: 1 });
  });

  it("counts a person once however many sessions they booked, and notes who clicked", () => {
    const result = countBookedAfter(
      [touch("a@x.ie", 0, "M1", { flowId: "F1" }), touch("a@x.ie", 0.1, "M1", { flowId: "F1", click: true }), touch("b@x.ie", 0, "M1", { flowId: "F1" })],
      new Map([
        ["a@x.ie", [b(T0 + DAY), b(T0 + DAY + 60 * 1000, "couples")]],
        ["b@x.ie", [b(T0 + DAY)]],
      ])
    );
    expect(result.byMessage).toEqual({
      M1: { people: 2, afterClick: 1, services: { individual: 2, couples: 1 }, clickServices: { individual: 1, couples: 1 } },
    });
  });

  it("is all zeros when nobody who engaged has a booking", () => {
    const result = countBookedAfter([touch("a@x.ie", 0, "M1")], new Map([["z@x.ie", [b(T0 + DAY)]]]));
    expect(result).toEqual({ byMessage: {}, byFlow: {}, byCampaign: {}, flows: NO_BOOKINGS, campaigns: NO_BOOKINGS });
  });
});

describe("formatRate", () => {
  it("shows a percentage, with a decimal under 10%, and a dash for nothing", () => {
    expect(formatRate(0.34)).toBe("34%");
    expect(formatRate(0.004)).toBe("0.4%");
    expect(formatRate(0)).toBe("0%");
    expect(formatRate(null)).toBe("-");
  });
});

describe("klaviyoErrorMessage", () => {
  it("explains rate limits and missing access in plain words", () => {
    expect(klaviyoErrorMessage(429)).toMatch(/Wait a minute/);
    expect(klaviyoErrorMessage(403)).toMatch(/KLAVIYO_READ_KEY/);
    expect(klaviyoErrorMessage(500)).toMatch(/500/);
    expect(klaviyoErrorMessage(400, "the list of campaigns", "Invalid sort.")).toBe(
      "Klaviyo did not accept the list of campaigns (400). Its reason: Invalid sort."
    );
  });
});
