// admin-receipts logic: which of a day's sessions get an insurance receipt,
// and what the client actually paid for each one. Pure functions, tested in
// logic.test.ts; index.ts fetches the inputs.
//
// How a session was paid, checked in this order (the first match wins):
//   1. Insurer-billed type (Irish Life, Laya, Vhi): the insurer pays us, so no
//      client receipt.
//   2. Card in the portal: a Stripe payment tagged with the appointment id
//      (create-payment-intent, pay-session).
//   3. Card on the website or settled later in the portal: a Stripe payment id
//      written into the appointment notes.
//   4. Bundle code (Acuity certificate): the bundle's price divided by its
//      sessions. The price is what was paid: the Acuity order total, else the
//      client's website bundle payment, else the bundle's list price (flagged).
//      Old clients' "Legacy" bundles have their own, lower prices, which is why
//      the list price alone isn't enough.
//   5. Portal bundle ("[Bundle: …]" note, no code): the hub package's amount
//      paid divided by its sessions.
//   6. Referral credit: nothing paid.
//   7. Paid in Acuity (amountPaid).
//   8. Anything else is free (price 0), unpaid, or needs a person to check.
//
// Care team calls, free consultations and internal types never get a receipt
// (classifyAppointment, the same rule as the rest of the admin).

import { classifyAppointment, type SessionKind } from "../admin-customer-insights/logic.ts";
import { BUNDLE_PRODUCTS } from "../admin-bundles/logic.ts";

export const TIME_ZONE = "Europe/Dublin";

/** The fields of an Acuity appointment this page reads. */
export interface ReceiptAppointment {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  datetime: string;
  type?: string | null;
  calendar?: string | null;
  calendarID?: number | null;
  canceled?: boolean | null;
  price?: string | null;
  priceSold?: string | null;
  paid?: string | null;
  amountPaid?: string | null;
  certificate?: string | null;
  notes?: string | null;
}

/** An Acuity certificate (bundle code), as /certificates returns it. */
export interface CertificateInfo {
  /** Acuity's id for the code; the portal stamps it on the Stripe payment. */
  id?: number | null;
  code: string;
  productID: number | null;
  orderID: number | null;
  name: string | null;
}

export interface ProductInfo {
  id: number;
  name: string;
  price: number | null;
}

/** A Stripe payment, in euros. */
export interface StripePayment {
  id: string;
  amount: number;
  refunded: number;
  /** ISO time it was taken. */
  created: string | null;
}

/** A bundle in the hub (user_packages). */
export interface HubPackage {
  packageName: string;
  totalSessions: number;
  amountPaid: number;
  purchasedAt: string | null;
  /** Copied from an Acuity bundle: amountPaid is then a list price, not a payment. */
  fromAcuity: boolean;
}

export interface ReceiptInputs {
  appointments: ReceiptAppointment[];
  /** Bundle codes, keyed by upper-case code. */
  certificates: Map<string, CertificateInfo>;
  products: Map<number, ProductInfo>;
  /** Acuity order id → total paid. */
  orderTotals: Map<number, number>;
  /** Portal card payments, keyed by Acuity appointment id. */
  stripeByAppointment: Map<number, StripePayment>;
  /** Stripe payments named in appointment notes, keyed by payment id. */
  stripeById: Map<string, StripePayment>;
  /** Website bundle purchases, keyed by lower-case email. */
  websiteBundlePayments: Map<string, StripePayment[]>;
  /** Hub bundles, keyed by lower-case email. */
  hubPackages: Map<string, HubPackage[]>;
  /**
   * Bundles bought in the portal, keyed by the Acuity code id. The portal
   * creates an Acuity code for each purchase (with no Acuity order) and stamps
   * its id on the Stripe payment as metadata acuity_certificate_id.
   */
  certificatePayments: Map<number, StripePayment>;
  /** Hub bundles linked to an Acuity code, keyed by the code id. */
  certificatePackages: Map<number, HubPackage>;
  /** Appointment ids paid with referral credit. */
  referralBookings: Set<string>;
  /** Acuity calendar id → accreditation label, e.g. "IACP Accredited". */
  accreditations: Map<number, string | null>;
}

/**
 *   ready   — paid, and the amount is known: goes in the export.
 *   check   — probably needs a receipt, but a person should confirm the amount.
 *   unpaid  — not paid yet: no receipt until it is.
 *   free    — nothing paid (price 0 or referral credit).
 *   insurer — billed to the insurer.
 */
export type ReceiptStatus = "ready" | "check" | "unpaid" | "free" | "insurer";

export type AmountSource =
  | "portal_card"
  | "website_card"
  | "portal_settlement"
  | "acuity_card"
  | "bundle_order"
  | "bundle_website_payment"
  | "bundle_list_price"
  | "portal_bundle"
  | "referral_credit"
  | "free"
  | "insurer"
  | "unpaid"
  | "unknown";

export const SOURCE_LABELS: Record<AmountSource, string> = {
  portal_card: "Card in the portal",
  website_card: "Card on the website",
  portal_settlement: "Paid later in the portal",
  acuity_card: "Paid in Acuity",
  bundle_order: "Bundle (Acuity order)",
  bundle_website_payment: "Bundle (website payment)",
  bundle_list_price: "Bundle (list price)",
  portal_bundle: "Bundle bought in the portal",
  referral_credit: "Referral credit",
  free: "Free",
  insurer: "Billed to the insurer",
  unpaid: "Not paid yet",
  unknown: "Not found",
};

export interface ReceiptRow {
  appointmentId: number;
  /** As Acuity sends it, with the offset. */
  start: string;
  /** Dublin date, YYYY-MM-DD. */
  date: string;
  /** Dublin time, HH:MM. */
  time: string;
  /** Days since 30 Dec 1899 in Dublin time: the "Start Time" the receipt tool reads. */
  startSerial: number;
  firstName: string;
  lastName: string;
  email: string;
  type: string;
  therapist: string;
  calendarId: number | null;
  kind: SessionKind;
  accreditation: string | null;
  /** Euros, or null when it isn't known. */
  amount: number | null;
  /** The session's price in Acuity, for reference. */
  listPrice: number | null;
  source: AmountSource;
  /** The bundle or payment it came from, in a few words. */
  detail: string | null;
  status: ReceiptStatus;
  warnings: string[];
}

export interface SkippedCounts {
  cancelled: number;
  /** Care team calls, free consultations and internal types. */
  notSessions: number;
}

export interface ReceiptsView {
  date: string;
  rows: ReceiptRow[];
  skipped: SkippedCounts;
  counts: Record<ReceiptStatus, number>;
  /** Sum of the ready rows' amounts. */
  readyTotal: number;
}

const INSURER_BILLED = /irish life|laya|vhi/i;
/** Insurance-plan bundles are paid by the client, so they are not insurer-billed. */
const INSURANCE_PLAN_BUNDLE = /insurance plan/i;
const WEBSITE_STRIPE_NOTE = /stripe payment id:\s*(pi_[A-Za-z0-9]+)/i;
const SETTLEMENT_NOTE = /PAID EUR ([0-9]+(?:\.[0-9]+)?) via My Fettle[^\n]*\(Stripe (pi_[A-Za-z0-9]+)\)/i;
const BUNDLE_NOTE = /\[Bundle: (.+?) \| Credits remaining: \d+\/(\d+)\]/;

/** Sessions billed to the insurer (Irish Life, Laya, Vhi): the client owes nothing. Shared with admin-reconciliation. */
export function isInsurerBilled(type: string | null | undefined): boolean {
  const name = String(type ?? "");
  return INSURER_BILLED.test(name) && !INSURANCE_PLAN_BUNDLE.test(name);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(value: string | null | undefined): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

/** How many sessions a bundle holds, from its name (or the known products). */
export function sessionsInBundle(name: string | null | undefined, productID?: number | null): number | null {
  const text = String(name ?? "").toLowerCase();
  if (/\bsingle\b/.test(text)) return 1;
  const times = text.match(/(\d+)\s*x\b/) ?? text.match(/\bx\s*(\d+)\b/);
  if (times) return parseInt(times[1], 10) || null;
  const sessions = text.match(/(\d+)\s*(?:therapy\s+)?sessions?\b/);
  if (sessions) return parseInt(sessions[1], 10) || null;
  const known = productID !== null && productID !== undefined ? BUNDLE_PRODUCTS[String(productID)] : undefined;
  return known ? known.sessions : null;
}

const DUBLIN_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Dublin wall-clock parts of an instant. */
export function dublinParts(ms: number): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts: Record<string, number> = {};
  for (const p of DUBLIN_PARTS.formatToParts(new Date(ms))) {
    if (p.type !== "literal") parts[p.type] = parseInt(p.value, 10);
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Dublin date (YYYY-MM-DD) and time (HH:MM) of an instant. */
export function dublinDateTime(ms: number): { date: string; time: string } {
  const p = dublinParts(ms);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

/** Spreadsheet serial (days since 30 Dec 1899) of the Dublin wall-clock time. */
export function spreadsheetSerial(ms: number): number {
  const p = dublinParts(ms);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round(((wall - Date.UTC(1899, 11, 30)) / 86_400_000) * 1e6) / 1e6;
}

/** The day before `today` (YYYY-MM-DD). */
export function previousDate(today: string): string {
  const ms = Date.parse(`${today}T12:00:00Z`) - 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

interface Resolution {
  amount: number | null;
  source: AmountSource;
  detail: string | null;
  status: ReceiptStatus;
  warnings: string[];
}

function paidAmount(p: StripePayment): number {
  return round2(Math.max(p.amount - p.refunded, 0));
}

function fromStripe(p: StripePayment, source: AmountSource, detail: string): Resolution {
  const amount = paidAmount(p);
  if (amount === 0) {
    return { amount: 0, source, detail, status: "check", warnings: ["The payment was refunded in full."] };
  }
  const warnings = p.refunded > 0 ? [`Part refunded (€${round2(p.refunded).toFixed(2)}).`] : [];
  return { amount, source, detail, status: warnings.length ? "check" : "ready", warnings };
}

function bundleResolution(appt: ReceiptAppointment, inputs: ReceiptInputs): Resolution {
  const code = String(appt.certificate ?? "").trim().toUpperCase();
  const cert = inputs.certificates.get(code);
  if (!cert) {
    return {
      amount: null,
      source: "unknown",
      detail: `Bundle code ${code}`,
      status: "check",
      warnings: ["The bundle code wasn't found in Acuity, so the amount is unknown."],
    };
  }
  const product = cert.productID !== null ? inputs.products.get(cert.productID) : undefined;
  const name = (product?.name || cert.name || "Bundle").trim();
  const certId = cert.id ?? null;
  const linked = certId !== null ? inputs.certificatePackages.get(certId) : undefined;
  const sessions = sessionsInBundle(name, cert.productID) ?? (linked && linked.totalSessions > 0 ? linked.totalSessions : null);
  if (!sessions) {
    return {
      amount: null,
      source: "unknown",
      detail: name,
      status: "check",
      warnings: ["Can't tell how many sessions this bundle holds."],
    };
  }
  const per = (total: number) => round2(total / sessions);
  const detail = (paid: number) => `${name}: €${paid.toFixed(2)} ÷ ${sessions}`;

  if (cert.orderID !== null && inputs.orderTotals.has(cert.orderID)) {
    const total = inputs.orderTotals.get(cert.orderID)!;
    if (total > 0) {
      return { amount: per(total), source: "bundle_order", detail: detail(total), status: "ready", warnings: [] };
    }
    return {
      amount: 0,
      source: "bundle_order",
      detail: detail(0),
      status: "check",
      warnings: ["The bundle's Acuity order total is €0 (given free, or paid another way)."],
    };
  }

  const portalPayment = certId !== null ? inputs.certificatePayments.get(certId) : undefined;
  if (portalPayment) {
    const paid = paidAmount(portalPayment);
    if (paid === 0) {
      return {
        amount: 0,
        source: "portal_bundle",
        detail: detail(0),
        status: "check",
        warnings: ["The portal payment for this bundle was refunded in full."],
      };
    }
    const warnings = portalPayment.refunded > 0 ? [`Part refunded (€${round2(portalPayment.refunded).toFixed(2)}).`] : [];
    return {
      amount: per(paid),
      source: "portal_bundle",
      detail: detail(paid),
      status: warnings.length ? "check" : "ready",
      warnings,
    };
  }

  const email = String(appt.email ?? "").trim().toLowerCase();
  const sessionAt = Date.parse(appt.datetime);
  const payments = (inputs.websiteBundlePayments.get(email) ?? []).filter(
    (p) => paidAmount(p) > 0 && (!p.created || Date.parse(p.created) <= sessionAt),
  );
  if (payments.length > 0) {
    const latest = [...payments].sort((a, b) => Date.parse(b.created ?? "") - Date.parse(a.created ?? ""))[0];
    const paid = paidAmount(latest);
    const sameAmount = payments.every((p) => paidAmount(p) === paid);
    return {
      amount: per(paid),
      source: "bundle_website_payment",
      detail: detail(paid),
      status: sameAmount ? "ready" : "check",
      warnings: sameAmount
        ? []
        : [`This client made ${payments.length} website bundle payments of different amounts; the latest is used.`],
    };
  }

  if (product?.price && product.price > 0) {
    return {
      amount: per(product.price),
      source: "bundle_list_price",
      detail: detail(product.price),
      status: "check",
      warnings: ["No order or payment found for this bundle, so its list price is used."],
    };
  }
  return {
    amount: null,
    source: "unknown",
    detail: name,
    status: "check",
    warnings: ["No order, payment or price found for this bundle."],
  };
}

function portalBundleResolution(appt: ReceiptAppointment, inputs: ReceiptInputs, match: RegExpMatchArray): Resolution {
  const name = match[1].trim();
  const total = parseInt(match[2], 10);
  const email = String(appt.email ?? "").trim().toLowerCase();
  const sessionAt = Date.parse(appt.datetime);
  const candidates = (inputs.hubPackages.get(email) ?? []).filter(
    (p) =>
      p.packageName.trim() === name &&
      p.totalSessions === total &&
      (!p.purchasedAt || Date.parse(p.purchasedAt) <= sessionAt),
  );
  if (candidates.length === 0) {
    return {
      amount: null,
      source: "unknown",
      detail: name,
      status: "check",
      warnings: ["Booked with a portal bundle, but the bundle wasn't found for this email."],
    };
  }
  const perSession = (p: HubPackage) => round2(p.amountPaid / p.totalSessions);
  const latest = [...candidates].sort((a, b) => Date.parse(b.purchasedAt ?? "") - Date.parse(a.purchasedAt ?? ""))[0];
  const amount = perSession(latest);
  const warnings: string[] = [];
  if (latest.fromAcuity) warnings.push("This bundle was copied from Acuity, so the amount is its list price.");
  if (!candidates.every((p) => perSession(p) === amount)) {
    warnings.push("This client has more than one such bundle at different prices; the latest is used.");
  }
  if (amount === 0) warnings.push("The bundle's amount paid is €0.");
  return {
    amount,
    source: latest.fromAcuity ? "bundle_list_price" : "portal_bundle",
    detail: `${name}: €${round2(latest.amountPaid).toFixed(2)} ÷ ${latest.totalSessions}`,
    status: warnings.length ? "check" : "ready",
    warnings,
  };
}

/** How one session was paid, and how much. */
export function resolvePayment(appt: ReceiptAppointment, inputs: ReceiptInputs): Resolution {
  const type = String(appt.type ?? "");
  const notes = String(appt.notes ?? "");

  if (isInsurerBilled(type)) {
    return { amount: null, source: "insurer", detail: null, status: "insurer", warnings: [] };
  }

  const portal = inputs.stripeByAppointment.get(appt.id);
  if (portal) return fromStripe(portal, "portal_card", portal.id);

  const settlement = notes.match(SETTLEMENT_NOTE);
  if (settlement) {
    const payment = inputs.stripeById.get(settlement[2]);
    if (payment) return fromStripe(payment, "portal_settlement", payment.id);
    return { amount: round2(parseFloat(settlement[1])), source: "portal_settlement", detail: settlement[2], status: "ready", warnings: [] };
  }

  const website = notes.match(WEBSITE_STRIPE_NOTE);
  if (website) {
    const payment = inputs.stripeById.get(website[1]);
    if (payment) return fromStripe(payment, "website_card", payment.id);
    return {
      amount: null,
      source: "website_card",
      detail: website[1],
      status: "check",
      warnings: ["Paid on the website, but the Stripe payment wasn't found."],
    };
  }

  if (String(appt.certificate ?? "").trim()) return bundleResolution(appt, inputs);

  const bundleNote = notes.match(BUNDLE_NOTE);
  if (bundleNote) return portalBundleResolution(appt, inputs, bundleNote);

  if (inputs.referralBookings.has(String(appt.id))) {
    return { amount: 0, source: "referral_credit", detail: null, status: "free", warnings: [] };
  }

  const amountPaid = num(appt.amountPaid);
  if (amountPaid !== null && amountPaid > 0) {
    return { amount: round2(amountPaid), source: "acuity_card", detail: null, status: "ready", warnings: [] };
  }

  const price = num(appt.priceSold) ?? num(appt.price) ?? 0;
  if (price <= 0) return { amount: 0, source: "free", detail: null, status: "free", warnings: [] };

  if (String(appt.paid ?? "").toLowerCase() === "yes") {
    return {
      amount: null,
      source: "unknown",
      detail: null,
      status: "check",
      warnings: ["Marked paid in Acuity, but no payment or bundle was found."],
    };
  }
  return { amount: null, source: "unpaid", detail: null, status: "unpaid", warnings: [] };
}

const RECEIPT_KINDS: ReadonlySet<SessionKind> = new Set(["therapy", "intro", "assessment"]);

/** The receipts view for one day's appointments. */
export function buildReceiptsView(date: string, inputs: ReceiptInputs): ReceiptsView {
  const skipped: SkippedCounts = { cancelled: 0, notSessions: 0 };
  const rows: ReceiptRow[] = [];

  for (const appt of inputs.appointments) {
    if (appt.canceled) {
      skipped.cancelled++;
      continue;
    }
    const kind = classifyAppointment(appt);
    if (kind === "excluded") {
      skipped.notSessions++;
      continue;
    }
    const ms = Date.parse(appt.datetime);
    if (!Number.isFinite(ms)) continue;
    const when = dublinDateTime(ms);
    const resolution = resolvePayment(appt, inputs);
    const warnings = [...resolution.warnings];
    let status = resolution.status;

    if (!RECEIPT_KINDS.has(kind)) {
      warnings.unshift("Unrecognised session type: check it's a session.");
      if (status === "ready") status = "check";
    }
    const email = String(appt.email ?? "").trim();
    if (!email && (status === "ready" || status === "check")) {
      warnings.push("No email address.");
      status = "check";
    }
    const accreditation = appt.calendarID != null ? inputs.accreditations.get(appt.calendarID) ?? null : null;
    if (!accreditation && (status === "ready" || status === "check")) {
      warnings.push("No accreditation on file for this therapist.");
    }

    rows.push({
      appointmentId: appt.id,
      start: appt.datetime,
      date: when.date,
      time: when.time,
      startSerial: spreadsheetSerial(ms),
      firstName: String(appt.firstName ?? "").trim(),
      lastName: String(appt.lastName ?? "").trim(),
      email,
      type: String(appt.type ?? "").trim(),
      therapist: String(appt.calendar ?? "").trim(),
      calendarId: appt.calendarID ?? null,
      kind,
      accreditation,
      amount: resolution.amount,
      listPrice: num(appt.price),
      source: resolution.source,
      detail: resolution.detail,
      status,
      warnings,
    });
  }

  rows.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.appointmentId - b.appointmentId);
  const counts: Record<ReceiptStatus, number> = { ready: 0, check: 0, unpaid: 0, free: 0, insurer: 0 };
  let readyTotal = 0;
  for (const r of rows) {
    counts[r.status]++;
    if (r.status === "ready" && r.amount) readyTotal += r.amount;
  }
  return { date, rows, skipped, counts, readyTotal: round2(readyTotal) };
}
