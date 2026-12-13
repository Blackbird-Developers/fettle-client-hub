import { describe, expect, it } from "vitest";
import {
  type ReceiptAppointment,
  type ReceiptInputs,
  buildReceiptsView,
  dublinDateTime,
  previousDate,
  resolvePayment,
  sessionsInBundle,
  spreadsheetSerial,
} from "./logic.ts";

// Sample data only: invented names, emails and codes.
function appt(overrides: Partial<ReceiptAppointment> = {}): ReceiptAppointment {
  return {
    id: 1001,
    firstName: "Sam",
    lastName: "Sample",
    email: "sam@example.com",
    datetime: "2026-12-12T10:00:00+0000",
    type: "Individual Therapy Session (50 min)",
    calendar: "Therapist A",
    calendarID: 111,
    canceled: false,
    price: "95.00",
    priceSold: "95.00",
    paid: "no",
    amountPaid: "0.00",
    certificate: null,
    notes: "",
    ...overrides,
  };
}

function inputs(overrides: Partial<ReceiptInputs> = {}): ReceiptInputs {
  return {
    appointments: [],
    certificates: new Map(),
    products: new Map(),
    orderTotals: new Map(),
    stripeByAppointment: new Map(),
    stripeById: new Map(),
    websiteBundlePayments: new Map(),
    hubPackages: new Map(),
    certificatePayments: new Map(),
    certificatePackages: new Map(),
    referralBookings: new Set(),
    accreditations: new Map([[111, "IACP Accredited"]]),
    ...overrides,
  };
}

describe("sessionsInBundle", () => {
  it.each([
    ["Bundle 3 x 50min Zoom Sessions", 3],
    ["Bundle 6 x 50min Individual Therapy Sessions", 6],
    ["Therapy Bundle - 9 sessions", 9],
    ["Legacy Client Bundle 3 x 50min Individual Appointment Sessions", 3],
    ["5x Sessions ( Insurance plan )", 5],
    ["Youth Therapy Bundle 3x 60 min Sessions", 3],
    ["Couple's Therapy Bundle 3 x 60min Zoom Sessions", 3],
    ["Single session", 1],
    ["Single Couples session", 1],
  ])("%s holds %i", (name, sessions) => {
    expect(sessionsInBundle(name)).toBe(sessions);
  });

  it("falls back to the known products, else null", () => {
    expect(sessionsInBundle("Gift", 996385)).toBe(6);
    expect(sessionsInBundle("Gift voucher")).toBeNull();
  });
});

describe("dates", () => {
  it("gives Dublin wall-clock time in summer and winter", () => {
    expect(dublinDateTime(Date.parse("2026-07-01T09:30:00Z"))).toEqual({ date: "2026-07-01", time: "10:30" });
    expect(dublinDateTime(Date.parse("2026-12-12T23:30:00Z"))).toEqual({ date: "2026-12-12", time: "23:30" });
    expect(dublinDateTime(Date.parse("2026-06-30T23:30:00Z"))).toEqual({ date: "2026-07-01", time: "00:30" });
  });

  it("matches a spreadsheet's serial for the Dublin time", () => {
    // 27 May 2026 is serial 46169; 10:30 Dublin (09:30 UTC) is 0.4375 of a day.
    expect(spreadsheetSerial(Date.parse("2026-05-27T09:30:00Z"))).toBe(46169.4375);
    expect(spreadsheetSerial(Date.parse("2026-12-12T14:00:00Z"))).toBeCloseTo(46368.583333, 5);
  });

  it("finds the previous day across month ends", () => {
    expect(previousDate("2026-12-13")).toBe("2026-12-12");
    expect(previousDate("2027-01-01")).toBe("2026-12-31");
  });
});

describe("resolvePayment", () => {
  it("uses the portal card payment tagged with the appointment", () => {
    const r = resolvePayment(appt(), inputs({
      stripeByAppointment: new Map([[1001, { id: "pi_portal", amount: 95, refunded: 0, created: null }]]),
    }));
    expect(r).toMatchObject({ amount: 95, source: "portal_card", status: "ready" });
  });

  it("flags a refund for a person to check", () => {
    const full = resolvePayment(appt(), inputs({
      stripeByAppointment: new Map([[1001, { id: "pi_x", amount: 95, refunded: 95, created: null }]]),
    }));
    expect(full).toMatchObject({ amount: 0, status: "check" });
    const part = resolvePayment(appt(), inputs({
      stripeByAppointment: new Map([[1001, { id: "pi_x", amount: 95, refunded: 10, created: null }]]),
    }));
    expect(part).toMatchObject({ amount: 85, status: "check" });
  });

  it("reads a website payment from the notes", () => {
    const a = appt({ notes: "Client note\nStripe payment id: pi_web123" });
    const found = resolvePayment(a, inputs({
      stripeById: new Map([["pi_web123", { id: "pi_web123", amount: 95, refunded: 0, created: null }]]),
    }));
    expect(found).toMatchObject({ amount: 95, source: "website_card", status: "ready" });
    const missing = resolvePayment(a, inputs());
    expect(missing).toMatchObject({ amount: null, source: "website_card", status: "check" });
  });

  it("reads a payment settled later in the portal", () => {
    const a = appt({ notes: "PAID EUR 95.00 via My Fettle on 2026-12-11 (Stripe pi_settle1)" });
    expect(resolvePayment(a, inputs())).toMatchObject({ amount: 95, source: "portal_settlement", status: "ready" });
  });

  it("splits an Acuity bundle order over its sessions (legacy prices included)", () => {
    const a = appt({ certificate: "abc123" });
    const r = resolvePayment(a, inputs({
      certificates: new Map([["ABC123", { code: "ABC123", productID: 7, orderID: 55, name: null }]]),
      products: new Map([[7, { id: 7, name: "Legacy Client Bundle 3 x 50min Individual Appointment Sessions", price: 241.5 }]]),
      orderTotals: new Map([[55, 241.5]]),
    }));
    expect(r).toMatchObject({ amount: 80.5, source: "bundle_order", status: "ready" });
    expect(r.detail).toContain("÷ 3");
  });

  it("flags a €0 bundle order", () => {
    const r = resolvePayment(appt({ certificate: "FREE1" }), inputs({
      certificates: new Map([["FREE1", { code: "FREE1", productID: 7, orderID: 56, name: null }]]),
      products: new Map([[7, { id: 7, name: "Bundle 6 x 50min Zoom Sessions", price: 528 }]]),
      orderTotals: new Map([[56, 0]]),
    }));
    expect(r).toMatchObject({ amount: 0, status: "check" });
  });

  it("uses the client's website bundle payment when Acuity has no order", () => {
    const base = {
      certificates: new Map([["WEB9", { code: "WEB9", productID: 8, orderID: null, name: null }]]),
      products: new Map([[8, { id: 8, name: "Therapy Bundle - 9 sessions", price: 765 }]]),
    };
    const one = resolvePayment(appt({ certificate: "web9" }), inputs({
      ...base,
      websiteBundlePayments: new Map([["sam@example.com", [
        { id: "pi_b1", amount: 675, refunded: 0, created: "2026-11-01T10:00:00Z" },
        { id: "pi_late", amount: 999, refunded: 0, created: "2026-12-20T10:00:00Z" },
      ]]]),
    }));
    expect(one).toMatchObject({ amount: 75, source: "bundle_website_payment", status: "ready" });

    const two = resolvePayment(appt({ certificate: "web9" }), inputs({
      ...base,
      websiteBundlePayments: new Map([["sam@example.com", [
        { id: "pi_b1", amount: 675, refunded: 0, created: "2026-06-01T10:00:00Z" },
        { id: "pi_b2", amount: 765, refunded: 0, created: "2026-11-01T10:00:00Z" },
      ]]]),
    }));
    expect(two).toMatchObject({ amount: 85, status: "check" });
  });

  describe("bundles bought in the portal (Acuity code with no order)", () => {
    const portal = {
      certificates: new Map([["PORT6", { id: 5001, code: "PORT6", productID: 10, orderID: null, name: null }]]),
      products: new Map([[10, { id: 10, name: "Bundle 6 x 50min Individual Therapy Sessions", price: 600 }]]),
    };

    it("uses the portal payment stamped with the code, not the list price", () => {
      const r = resolvePayment(appt({ certificate: "port6" }), inputs({
        ...portal,
        certificatePayments: new Map([[5001, { id: "pi_portal", amount: 528, refunded: 0, created: "2026-11-20T10:00:00Z" }]]),
        // A website bundle payment for the same email must not win over the exact match.
        websiteBundlePayments: new Map([["sam@example.com", [
          { id: "pi_web", amount: 765, refunded: 0, created: "2026-06-01T10:00:00Z" },
        ]]]),
      }));
      expect(r).toMatchObject({ amount: 88, source: "portal_bundle", status: "ready", warnings: [] });
      expect(r.detail).toBe("Bundle 6 x 50min Individual Therapy Sessions: €528.00 ÷ 6");
    });

    it("splits a single-session credit over one session", () => {
      const r = resolvePayment(appt({ certificate: "ONE1" }), inputs({
        certificates: new Map([["ONE1", { id: 5002, code: "ONE1", productID: 11, orderID: null, name: null }]]),
        products: new Map([[11, { id: 11, name: "Single session", price: 85 }]]),
        certificatePayments: new Map([[5002, { id: "pi_one", amount: 95, refunded: 0, created: "2026-12-01T10:00:00Z" }]]),
      }));
      expect(r).toMatchObject({ amount: 95, source: "portal_bundle", status: "ready" });
    });

    it("flags a refunded portal payment", () => {
      const full = resolvePayment(appt({ certificate: "port6" }), inputs({
        ...portal,
        certificatePayments: new Map([[5001, { id: "pi_portal", amount: 528, refunded: 528, created: null }]]),
      }));
      expect(full).toMatchObject({ amount: 0, source: "portal_bundle", status: "check" });

      const part = resolvePayment(appt({ certificate: "port6" }), inputs({
        ...portal,
        certificatePayments: new Map([[5001, { id: "pi_portal", amount: 528, refunded: 48, created: null }]]),
      }));
      expect(part).toMatchObject({ amount: 80, source: "portal_bundle", status: "check" });
    });

    it("takes the session count from the linked portal bundle when the name doesn't say", () => {
      const r = resolvePayment(appt({ certificate: "FIRST4" }), inputs({
        certificates: new Map([["FIRST4", { id: 5003, code: "FIRST4", productID: 12, orderID: null, name: null }]]),
        products: new Map([[12, { id: 12, name: "First Steps Bundle - November 2026", price: 340 }]]),
        certificatePackages: new Map([[5003, {
          packageName: "First Steps Bundle - November 2026", totalSessions: 4, amountPaid: 300, purchasedAt: null, fromAcuity: true,
        }]]),
        certificatePayments: new Map([[5003, { id: "pi_first", amount: 300, refunded: 0, created: null }]]),
      }));
      expect(r).toMatchObject({ amount: 75, source: "portal_bundle", status: "ready" });
    });

    it("still prefers an Acuity order when the code has one", () => {
      const r = resolvePayment(appt({ certificate: "port6" }), inputs({
        certificates: new Map([["PORT6", { id: 5001, code: "PORT6", productID: 10, orderID: 77, name: null }]]),
        products: portal.products,
        orderTotals: new Map([[77, 540]]),
        certificatePayments: new Map([[5001, { id: "pi_portal", amount: 528, refunded: 0, created: null }]]),
      }));
      expect(r).toMatchObject({ amount: 90, source: "bundle_order" });
    });
  });

  it("falls back to the list price, flagged", () => {
    const r = resolvePayment(appt({ certificate: "LIST1" }), inputs({
      certificates: new Map([["LIST1", { code: "LIST1", productID: 9, orderID: null, name: null }]]),
      products: new Map([[9, { id: 9, name: "Bundle 3 x 50min Zoom Sessions", price: 271.5 }]]),
    }));
    expect(r).toMatchObject({ amount: 90.5, source: "bundle_list_price", status: "check" });
  });

  it("flags an unknown bundle code", () => {
    expect(resolvePayment(appt({ certificate: "NOPE" }), inputs())).toMatchObject({ amount: null, status: "check" });
  });

  it("uses a portal bundle's amount paid", () => {
    const a = appt({ notes: "[Bundle: 6 Session Bundle | Credits remaining: 4/6]" });
    const r = resolvePayment(a, inputs({
      hubPackages: new Map([["sam@example.com", [
        { packageName: "6 Session Bundle", totalSessions: 6, amountPaid: 528, purchasedAt: "2026-11-20T10:00:00Z", fromAcuity: false },
      ]]]),
    }));
    expect(r).toMatchObject({ amount: 88, source: "portal_bundle", status: "ready" });
  });

  it("flags a portal bundle copied from Acuity or not found", () => {
    const a = appt({ notes: "[Bundle: 3 Session Bundle | Credits remaining: 1/3]" });
    const copied = resolvePayment(a, inputs({
      hubPackages: new Map([["sam@example.com", [
        { packageName: "3 Session Bundle", totalSessions: 3, amountPaid: 271.5, purchasedAt: null, fromAcuity: true },
      ]]]),
    }));
    expect(copied).toMatchObject({ amount: 90.5, source: "bundle_list_price", status: "check" });
    expect(resolvePayment(a, inputs())).toMatchObject({ amount: null, status: "check" });
  });

  it("treats referral credit and price 0 as free", () => {
    expect(resolvePayment(appt(), inputs({ referralBookings: new Set(["1001"]) })))
      .toMatchObject({ amount: 0, source: "referral_credit", status: "free" });
    expect(resolvePayment(appt({ price: "0.00", priceSold: "0.00" }), inputs()))
      .toMatchObject({ amount: 0, source: "free", status: "free" });
  });

  it("uses Acuity's amount paid", () => {
    expect(resolvePayment(appt({ paid: "yes", amountPaid: "95.00" }), inputs()))
      .toMatchObject({ amount: 95, source: "acuity_card", status: "ready" });
  });

  it("flags paid-in-Acuity with no evidence, and leaves unpaid as unpaid", () => {
    expect(resolvePayment(appt({ paid: "yes" }), inputs())).toMatchObject({ amount: null, status: "check" });
    expect(resolvePayment(appt(), inputs())).toMatchObject({ amount: null, source: "unpaid", status: "unpaid" });
  });

  it("leaves insurer-billed sessions out, but not client-paid insurance-plan bundles", () => {
    expect(resolvePayment(appt({ type: "Laya Healthcare Session" }), inputs())).toMatchObject({ status: "insurer" });
    const plan = resolvePayment(appt({ type: "Insurance plan session", certificate: "PLAN5" }), inputs({
      certificates: new Map([["PLAN5", { code: "PLAN5", productID: 10, orderID: 60, name: null }]]),
      products: new Map([[10, { id: 10, name: "5x Sessions ( Insurance plan )", price: 434.99 }]]),
      orderTotals: new Map([[60, 434.99]]),
    }));
    expect(plan).toMatchObject({ amount: 87, status: "ready" });
  });
});

describe("buildReceiptsView", () => {
  it("leaves out cancelled sessions, care team calls and free consultations", () => {
    const view = buildReceiptsView("2026-12-12", inputs({
      appointments: [
        appt({ id: 1, paid: "yes", amountPaid: "95.00" }),
        appt({ id: 2, canceled: true }),
        appt({ id: 3, type: "Fettle After session care call", calendarID: 14071650 }),
        appt({ id: 4, type: "Anything at all", calendarID: 12862331 }),
        appt({ id: 5, type: "Let's Talk - Free 20 Minute Consultation", price: "0.00" }),
      ],
    }));
    expect(view.rows.map((r) => r.appointmentId)).toEqual([1]);
    expect(view.skipped).toEqual({ cancelled: 1, notSessions: 3 });
    expect(view.counts.ready).toBe(1);
    expect(view.readyTotal).toBe(95);
  });

  it("fills the row and orders by start time", () => {
    const view = buildReceiptsView("2026-12-12", inputs({
      appointments: [
        appt({ id: 9, datetime: "2026-12-12T15:00:00+0000", paid: "yes", amountPaid: "95.00" }),
        appt({ id: 8, datetime: "2026-12-12T09:00:00+0000", calendarID: 222, calendar: "Therapist B " }),
      ],
    }));
    expect(view.rows.map((r) => r.appointmentId)).toEqual([8, 9]);
    const [first, second] = view.rows;
    expect(first).toMatchObject({ date: "2026-12-12", time: "09:00", therapist: "Therapist B", status: "unpaid", accreditation: null });
    expect(second).toMatchObject({ time: "15:00", accreditation: "IACP Accredited", amount: 95, warnings: [] });
  });

  it("flags rows with no email, no accreditation or an unrecognised type", () => {
    const view = buildReceiptsView("2026-12-12", inputs({
      appointments: [
        appt({ id: 1, email: "", paid: "yes", amountPaid: "95.00" }),
        appt({ id: 2, calendarID: 999, paid: "yes", amountPaid: "95.00" }),
        appt({ id: 3, type: "Something new", paid: "yes", amountPaid: "95.00" }),
      ],
    }));
    const byId = new Map(view.rows.map((r) => [r.appointmentId, r]));
    expect(byId.get(1)).toMatchObject({ status: "check" });
    expect(byId.get(1)!.warnings).toContain("No email address.");
    expect(byId.get(2)).toMatchObject({ status: "ready" });
    expect(byId.get(2)!.warnings).toContain("No accreditation on file for this therapist.");
    expect(byId.get(3)).toMatchObject({ status: "check", kind: "unknown" });
  });
});
