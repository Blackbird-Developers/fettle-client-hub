import { describe, expect, it } from "vitest";
import {
  type ReconRow,
  chartMonths,
  isUnpaidSoon,
  matchesFilter,
  matchesQuery,
  paidLine,
  pastRows,
  percent,
  reconciliationCsv,
  statusLabel,
  totalsOf,
  upcomingRows,
} from "./adminReconciliation";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-18T12:00:00Z");

function row(patch: Partial<ReconRow> = {}): ReconRow {
  return {
    id: 1,
    customerKey: "email:ann@example.com",
    name: "Ann Archer",
    email: "ann@example.com",
    phone: "087 000 0001",
    type: "Individual Therapy Session",
    kind: "therapy",
    therapist: "Sample Therapist",
    calendarId: 1,
    at: NOW - DAY,
    createdAt: NOW - 10 * DAY,
    priceCents: 9500,
    status: "held_unpaid",
    colour: "red",
    paidBy: null,
    paidAt: null,
    paymentId: null,
    onTime: null,
    deadline: NOW - 3 * DAY,
    labels: [],
    check: false,
    note: null,
    ...patch,
  };
}

const paidLate = row({ id: 2, status: "paid", colour: "green", paidBy: "stripe_email", paidAt: NOW - 2 * DAY, onTime: false });
const paidOnTime = row({ id: 3, status: "paid", colour: "green", paidBy: "stripe_booking", paidAt: NOW - 5 * DAY, onTime: true });
const acuityOnly = row({ id: 4, status: "paid", colour: "green", paidBy: "acuity" });
const noteMissing = row({ id: 8, status: "paid", colour: "green", paidBy: "stripe_note", check: true });
const free = row({ id: 5, status: "no_charge", colour: "grey", priceCents: 0 });
const insurer = row({ id: 6, status: "insurer", colour: "grey" });
const neverPaid = row({ id: 7 });

describe("matchesFilter", () => {
  it("sorts each session into the page's tabs", () => {
    const all = [neverPaid, paidLate, paidOnTime, acuityOnly, free, insurer, noteMissing];
    const ids = (filter: Parameters<typeof matchesFilter>[1]) => all.filter((r) => matchesFilter(r, filter)).map((r) => r.id);
    expect(ids("not_paid")).toEqual([7]);
    expect(ids("paid_late")).toEqual([2]);
    expect(ids("check")).toEqual([8]);
    expect(ids("paid")).toEqual([2, 3, 4, 8]);
    expect(ids("no_charge")).toEqual([5, 6]);
    expect(ids("all")).toHaveLength(7);
  });
});

describe("upcomingRows and pastRows", () => {
  const soon = row({ id: 10, at: NOW + DAY, status: "in_time", colour: "orange" });
  const sooner = row({ id: 11, at: NOW + 3_600_000, status: "overdue", colour: "red" });
  const old = row({ id: 12, at: Date.parse("2026-11-02T10:00:00Z") });
  const recent = row({ id: 13, at: Date.parse("2026-12-17T23:30:00Z") });

  it("lists upcoming sessions soonest first", () => {
    expect(upcomingRows([soon, old, sooner], NOW).map((r) => r.id)).toEqual([11, 10]);
  });

  it("lists past sessions in the picked dates, by Dublin day, latest first", () => {
    const rows = pastRows([soon, old, recent], { from: "2026-12-01", to: "2026-12-17" }, NOW);
    expect(rows.map((r) => r.id)).toEqual([13]);
    expect(pastRows([old, recent], { from: "2026-11-01", to: "2026-12-18" }, NOW).map((r) => r.id)).toEqual([13, 12]);
  });
});

describe("paidLine", () => {
  it("says how and when it was paid, and if it was late", () => {
    expect(paidLine(paidLate)).toBe("Card, matched by the client's email · 16 Dec 2026, late");
    expect(paidLine(neverPaid)).toBeNull();
    // Already in the status.
    expect(paidLine(acuityOnly)).toBeNull();
  });
});

describe("statusLabel", () => {
  it("says when Acuity is the only record of the payment", () => {
    expect(statusLabel(acuityOnly)).toBe("Paid (noted in Acuity)");
    expect(statusLabel(paidOnTime)).toBe("Paid");
    expect(statusLabel(neverPaid)).toBe("Held, never paid");
  });
});

describe("matchesQuery", () => {
  it("finds by name, email, phone or therapist", () => {
    expect(matchesQuery(neverPaid, "archer")).toBe(true);
    expect(matchesQuery(neverPaid, "sample")).toBe(true);
    expect(matchesQuery(neverPaid, "087")).toBe(true);
    expect(matchesQuery(neverPaid, "nobody")).toBe(false);
    expect(matchesQuery(neverPaid, "  ")).toBe(true);
  });
});

describe("chartMonths", () => {
  it("groups each month into the chart's bars", () => {
    const [m] = chartMonths([{ month: "2026-11", ...totalsOf([neverPaid, paidLate, paidOnTime, acuityOnly, free, insurer]) }]);
    expect(m).toMatchObject({
      month: "2026-11",
      label: "Nov 26",
      paidOnTime: 1,
      paidLate: 1,
      paidOther: 1,
      neverPaid: 1,
      noCharge: 2,
      neverPaidCents: 9500,
      sessions: 6,
    });
  });
});

describe("percent", () => {
  it("shows one decimal under 10%", () => {
    expect(percent(1, 40)).toBe("2.5%");
    expect(percent(1, 4)).toBe("25%");
    expect(percent(1, 0)).toBe("–");
  });
});

describe("isUnpaidSoon", () => {
  it("is true for any unpaid status and false otherwise", () => {
    expect(isUnpaidSoon({ payment: { status: "overdue" } })).toBe(true);
    expect(isUnpaidSoon({ payment: { status: "in_time" } })).toBe(true);
    expect(isUnpaidSoon({ payment: { status: "paid" } })).toBe(false);
    expect(isUnpaidSoon({ payment: { status: "unknown" } })).toBe(false);
    expect(isUnpaidSoon({})).toBe(false);
  });
});

describe("reconciliationCsv", () => {
  it("writes one line per session and keeps formulas as text", () => {
    const csv = reconciliationCsv([row({ name: "=HYPERLINK(1)", labels: ["Card Declined"] }), paidLate]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Session,Client,Email,Phone,Therapist,Type,Price (EUR),Status,How paid,Paid on,On time,Labels,Note");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("'=HYPERLINK(1)");
    expect(lines[1]).toContain("95.00,\"Held, never paid\"");
    expect(lines[1]).toContain("Card Declined");
    expect(lines[2]).toContain(",No,");
    expect(reconciliationCsv([acuityOnly]).split("\n")[1]).toContain("Paid (noted in Acuity),Noted as paid in Acuity");
  });
});
