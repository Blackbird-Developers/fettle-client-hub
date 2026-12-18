// Pure logic for the admin "Reconciliation" page and the Live page's
// "not paid" list: was each booked session paid, checked against Stripe. No
// Deno or network imports, so the same file runs in the edge functions, the
// browser and Vitest (logic.test.ts).
//
// Fettle's terms ask clients to pay 48 hours before a session. Each session
// (therapy, paid intro calls, assessments and psychiatry; not cancelled) gets
// one status:
//
//   green   paid         a payment was found (see the order below)
//   grey    no_charge    nothing to pay: price 0 after any discount code
//   grey    insurer      billed to the insurer (Irish Life, Laya, Vhi types)
//   orange  in_time      not paid yet, more than 48 hours before the session
//   red     overdue      not paid, under 48 hours to go
//   red     held_unpaid  the session time has passed and it was never paid
//   grey    unknown      the copy hasn't read this booking's payment fields yet
//
// How a session counts as paid, first match wins:
//   1. A Stripe payment tagged with this appointment (My Fettle card payments
//      and settlements stamp acuity_appointment_id).
//   2. A Stripe payment id in the appointment notes (website booking form, or
//      settling later in My Fettle). Trusted even when the payment isn't in
//      the Stripe copy yet: those notes are written only after payment.
//   3. A bundle: a code Acuity accepted as payment, or My Fettle's
//      "[Bundle: …]" note. The bundle itself was paid when it was bought.
//   4. Referral credit.
//   5. The same client's Stripe payment, by email: not a bundle purchase,
//      covering at least AMOUNT_SHARE of the price, made no earlier than
//      EARLY_DAYS before the booking (or LOOKBACK_DAYS before the session if
//      the booking date is unknown) and no later than LATE_DAYS after the
//      session. Sessions are matched oldest first, each to the earliest such
//      payment, and a payment covers more than one session only while enough
//      of it is left.
//   6. Acuity recorded a payment or marked it paid, but no Stripe payment was
//      found: counted as paid, flagged "check" for a person to look at.
//
// Paid on time = paid by the deadline: 48 hours before the session, or the
// session's start for a booking made later than that.

import { classifyAppointment, customerKey, normalizeEmail } from "../admin-customer-insights/logic.ts";
import { isInsurerBilled } from "../admin-receipts/logic.ts";
import {
  type AcuityMirrorAppointment,
  euroCents,
  hasBundleNote,
  paymentRefFromNotes,
} from "../acuity-appointments-mirror/logic.ts";

export const TIME_ZONE = "Europe/Dublin";
export const PAYMENT_DEADLINE_HOURS = 48;
/** A payment covers a session when at least this share of its price is left on it. */
export const AMOUNT_SHARE = 0.8;
/** Payments up to this many days before the booking was made still count (paid first, booked after). */
export const EARLY_DAYS = 2;
/** When the booking date is unknown: payments up to this many days before the session. */
export const LOOKBACK_DAYS = 120;
/** Payments up to this many days after the session still count (paid late). */
export const LATE_DAYS = 60;
/** Months in the page's year overview, the current one included. */
export const OVERVIEW_MONTHS = 13;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const DEADLINE_MS = PAYMENT_DEADLINE_HOURS * HOUR_MS;

export type PaymentStatus = "paid" | "no_charge" | "insurer" | "in_time" | "overdue" | "held_unpaid" | "unknown";
export type PaymentColour = "green" | "orange" | "red" | "grey";
export type PaidBy =
  | "stripe_booking"
  | "stripe_note"
  | "stripe_email"
  | "bundle"
  | "referral_credit"
  | "acuity";

export const STATUS_COLOUR: Record<PaymentStatus, PaymentColour> = {
  paid: "green",
  no_charge: "grey",
  insurer: "grey",
  in_time: "orange",
  overdue: "red",
  held_unpaid: "red",
  unknown: "grey",
};

export const STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: "Paid",
  no_charge: "No charge",
  insurer: "Billed to insurer",
  in_time: "Still in time to pay",
  overdue: "Past the 48-hour deadline",
  held_unpaid: "Held, never paid",
  unknown: "Not checked yet",
};

export const PAID_BY_LABELS: Record<PaidBy, string> = {
  stripe_booking: "Card, tagged with this booking",
  stripe_note: "Card, payment id in the booking notes",
  stripe_email: "Card, matched by the client's email",
  bundle: "Bundle",
  referral_credit: "Referral credit",
  acuity: "Paid in Acuity, not found in Stripe",
};

/** A booked session, as admin_reconciliation_data() returns it. */
export interface ReconAppointment {
  id: number;
  customerKey: string;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  type: string | null;
  kind: "therapy" | "intro" | "assessment";
  calendarId: number | null;
  calendar: string | null;
  /** Session start (ms). */
  at: number;
  /** When the booking was made (ms), if known. */
  createdAt: number | null;
  priceCents: number | null;
  amountPaidCents: number | null;
  acuityPaid: boolean | null;
  certificate: string | null;
  bundleNote: boolean;
  paymentRef: string | null;
  labels: string[];
  bookingSource: string | null;
  /** The copy has read this booking's payment fields. */
  paymentFieldsRead: boolean;
  referralCredit: boolean;
}

/** A Stripe payment that took money, as admin_reconciliation_data() returns it. */
export interface ReconPayment {
  id: string;
  created: number;
  email: string | null;
  /** Received minus refunded, cents. */
  amountCents: number;
  kind: string;
  origin: string;
  appointmentId: number | null;
}

export interface ReconRow {
  id: number;
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  type: string | null;
  kind: ReconAppointment["kind"];
  therapist: string | null;
  calendarId: number | null;
  at: number;
  createdAt: number | null;
  priceCents: number | null;
  status: PaymentStatus;
  colour: PaymentColour;
  paidBy: PaidBy | null;
  /** When the matched Stripe payment was made; null when unknown. */
  paidAt: number | null;
  paymentId: string | null;
  /** Paid by the deadline; null when not paid or the time isn't known. */
  onTime: boolean | null;
  /** 48 hours before the session, or its start for a later booking. */
  deadline: number;
  labels: string[];
  /** Needs a person to check (e.g. marked paid in Acuity but not found in Stripe). */
  check: boolean;
  note: string | null;
}

// ---------------------------------------------------------------------------
// Reading admin_reconciliation_data()
// ---------------------------------------------------------------------------

const KINDS = new Set(["therapy", "intro", "assessment"]);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseReconData(raw: unknown): { appointments: ReconAppointment[]; payments: ReconPayment[] } {
  const data = (raw ?? {}) as { appointments?: unknown; payments?: unknown };
  const appointments: ReconAppointment[] = [];
  for (const item of Array.isArray(data.appointments) ? data.appointments : []) {
    if (!Array.isArray(item)) continue;
    const [id, customerKey, email, phone, firstName, lastName, type, kind, calendarId, calendar, at, createdAt,
      priceCents, amountPaidCents, acuityPaid, certificate, bundleNote, paymentRef, labels, bookingSource,
      paymentFieldsRead, referralCredit] = item;
    if (typeof id !== "number" || typeof customerKey !== "string" || typeof at !== "number") continue;
    if (typeof kind !== "string" || !KINDS.has(kind)) continue;
    appointments.push({
      id,
      customerKey,
      email: str(email),
      phone: str(phone),
      firstName: str(firstName),
      lastName: str(lastName),
      type: str(type),
      kind: kind as ReconAppointment["kind"],
      calendarId: num(calendarId),
      calendar: str(calendar),
      at,
      createdAt: num(createdAt),
      priceCents: num(priceCents),
      amountPaidCents: num(amountPaidCents),
      acuityPaid: typeof acuityPaid === "boolean" ? acuityPaid : null,
      certificate: str(certificate),
      bundleNote: bundleNote === true,
      paymentRef: str(paymentRef),
      labels: Array.isArray(labels) ? labels.map(str).filter((l): l is string => l !== null) : [],
      bookingSource: str(bookingSource),
      paymentFieldsRead: paymentFieldsRead === true,
      referralCredit: referralCredit === true,
    });
  }
  const payments: ReconPayment[] = [];
  for (const item of Array.isArray(data.payments) ? data.payments : []) {
    if (!Array.isArray(item)) continue;
    const [id, created, email, amountCents, kind, origin, appointmentId] = item;
    if (typeof id !== "string" || typeof created !== "number" || typeof amountCents !== "number") continue;
    if (amountCents <= 0) continue;
    payments.push({
      id,
      created,
      email: normalizeEmail(typeof email === "string" ? email : null),
      amountCents,
      kind: str(kind) ?? "other",
      origin: str(origin) ?? "other",
      appointmentId: num(appointmentId),
    });
  }
  return { appointments, payments };
}

/**
 * A booking as Acuity lists it right now (the Live page reads Acuity
 * directly), in the same shape. Null for cancelled bookings and anything that
 * isn't a session.
 */
export function fromAcuity(appt: AcuityMirrorAppointment, referralCredit = false): ReconAppointment | null {
  if (appt.canceled) return null;
  const kind = classifyAppointment(appt);
  if (kind !== "therapy" && kind !== "intro" && kind !== "assessment") return null;
  const at = Date.parse(appt.datetime);
  if (Number.isNaN(at)) return null;
  const created = Date.parse(appt.datetimeCreated ?? "");
  return {
    id: appt.id,
    customerKey: customerKey(appt),
    email: str(appt.email),
    phone: str(appt.phone),
    firstName: str(appt.firstName),
    lastName: str(appt.lastName),
    type: str(appt.type),
    kind,
    calendarId: appt.calendarID ?? null,
    calendar: str(appt.calendar),
    at,
    createdAt: Number.isNaN(created) ? null : created,
    priceCents: euroCents(appt.priceSold) ?? euroCents(appt.price),
    amountPaidCents: euroCents(appt.amountPaid),
    acuityPaid: appt.paid ? String(appt.paid).trim().toLowerCase() === "yes" : null,
    certificate: str(appt.certificate),
    bundleNote: hasBundleNote(appt.notes),
    paymentRef: paymentRefFromNotes(appt.notes),
    labels: (appt.labels ?? []).map((l) => str(l.name)).filter((l): l is string => l !== null),
    bookingSource: null,
    paymentFieldsRead: true,
    referralCredit,
  };
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export function deadlineFor(appt: Pick<ReconAppointment, "at" | "createdAt">): number {
  const deadline = appt.at - DEADLINE_MS;
  return appt.createdAt !== null && appt.createdAt > deadline ? appt.at : deadline;
}

function fullName(appt: ReconAppointment): string | null {
  return [appt.firstName, appt.lastName].filter(Boolean).join(" ") || null;
}

function unpaidStatus(appt: ReconAppointment, now: number): PaymentStatus {
  if (appt.at <= now) return "held_unpaid";
  return now >= appt.at - DEADLINE_MS ? "overdue" : "in_time";
}

/**
 * Every session's payment status. `now` decides orange or red for sessions
 * not paid yet; payments made after `now` are ignored.
 */
export function reconcile(appointments: ReconAppointment[], payments: ReconPayment[], now: number): ReconRow[] {
  const sorted = [...appointments].sort((a, b) => a.at - b.at || a.id - b.id);
  const appointmentIds = new Set(sorted.map((a) => a.id));
  const usable = payments.filter((p) => p.created <= now && p.amountCents > 0);
  const byId = new Map(usable.map((p) => [p.id, p]));
  const byAppointment = new Map<number, ReconPayment>();
  for (const p of usable) {
    if (p.appointmentId !== null && !byAppointment.has(p.appointmentId)) byAppointment.set(p.appointmentId, p);
  }
  /** Cents still unclaimed on each payment. */
  const left = new Map(usable.map((p) => [p.id, p.amountCents]));
  const take = (p: ReconPayment, cents: number) => left.set(p.id, Math.max(0, (left.get(p.id) ?? 0) - cents));

  const rows = new Map<number, ReconRow>();
  const base = (appt: ReconAppointment): ReconRow => ({
    id: appt.id,
    customerKey: appt.customerKey,
    name: fullName(appt),
    email: appt.email,
    phone: appt.phone,
    type: appt.type,
    kind: appt.kind,
    therapist: appt.calendar,
    calendarId: appt.calendarId,
    at: appt.at,
    createdAt: appt.createdAt,
    priceCents: appt.priceCents,
    status: "unknown",
    colour: "grey",
    paidBy: null,
    paidAt: null,
    paymentId: null,
    onTime: null,
    deadline: deadlineFor(appt),
    labels: appt.labels,
    check: false,
    note: null,
  });
  const set = (row: ReconRow, status: PaymentStatus, extra: Partial<ReconRow> = {}) =>
    rows.set(row.id, { ...row, ...extra, status, colour: STATUS_COLOUR[status] });
  const paidWith = (row: ReconRow, paidBy: PaidBy, payment: ReconPayment | null, extra: Partial<ReconRow> = {}) =>
    set(row, "paid", {
      paidBy,
      paidAt: payment?.created ?? null,
      paymentId: payment?.id ?? null,
      onTime: payment ? payment.created <= row.deadline : null,
      ...extra,
    });

  // Pass 1: everything that doesn't depend on other sessions.
  const toMatch: ReconAppointment[] = [];
  for (const appt of sorted) {
    const row = base(appt);
    if (isInsurerBilled(appt.type)) {
      set(row, "insurer");
      continue;
    }
    if (!appt.paymentFieldsRead) {
      set(row, "unknown");
      continue;
    }
    const tagged = byAppointment.get(appt.id);
    if (tagged) {
      take(tagged, tagged.amountCents);
      paidWith(row, "stripe_booking", tagged);
      continue;
    }
    if (appt.paymentRef) {
      const payment = byId.get(appt.paymentRef) ?? null;
      if (payment) take(payment, payment.amountCents);
      paidWith(row, "stripe_note", payment, {
        paymentId: appt.paymentRef,
        check: payment === null,
        note: payment === null ? "Payment id is in the booking notes but not in the Stripe copy yet." : null,
      });
      continue;
    }
    if ((appt.certificate && (appt.acuityPaid === true || appt.priceCents === 0)) || appt.bundleNote) {
      paidWith(row, "bundle", null);
      continue;
    }
    if (appt.referralCredit) {
      paidWith(row, "referral_credit", null);
      continue;
    }
    if (appt.priceCents === null) {
      set(row, "unknown", { note: "Acuity gave no price for this booking." });
      continue;
    }
    if (appt.priceCents === 0) {
      set(row, "no_charge");
      continue;
    }
    rows.set(row.id, row);
    toMatch.push(appt);
  }

  // Pass 2: the client's own Stripe payments, by email, oldest session first.
  const byEmail = new Map<string, ReconPayment[]>();
  for (const p of usable) {
    // A payment tagged for another session that's still booked stays with it.
    if (!p.email || p.kind === "bundle" || (p.appointmentId !== null && appointmentIds.has(p.appointmentId))) continue;
    const list = byEmail.get(p.email);
    if (list) list.push(p);
    else byEmail.set(p.email, [p]);
  }
  for (const list of byEmail.values()) list.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id));

  for (const appt of toMatch) {
    const row = rows.get(appt.id)!;
    const price = appt.priceCents ?? 0;
    const email = normalizeEmail(appt.email);
    const earliest =
      appt.createdAt !== null ? appt.createdAt - EARLY_DAYS * DAY_MS : appt.at - LOOKBACK_DAYS * DAY_MS;
    const latest = appt.at + LATE_DAYS * DAY_MS;
    const payment = (email ? byEmail.get(email) ?? [] : []).find(
      (p) => p.created >= earliest && p.created <= latest && (left.get(p.id) ?? 0) >= price * AMOUNT_SHARE
    );
    if (payment) {
      take(payment, price);
      paidWith(row, "stripe_email", payment);
      continue;
    }
    if ((appt.amountPaidCents ?? 0) > 0 || appt.acuityPaid === true) {
      paidWith(row, "acuity", null, {
        check: true,
        note:
          (appt.amountPaidCents ?? 0) > 0
            ? "Acuity recorded a payment, but no Stripe payment from this client's email matches it."
            : "Marked paid in Acuity, but no payment or bundle was found.",
      });
      continue;
    }
    set(row, unpaidStatus(appt, now));
  }

  return sorted.map((a) => rows.get(a.id)!);
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export interface ReconTotals {
  sessions: number;
  paid: number;
  paidOnTime: number;
  paidLate: number;
  /** Paid with no payment time: bundles, referral credit, Acuity-only. */
  paidOther: number;
  noCharge: number;
  insurer: number;
  inTime: number;
  overdue: number;
  heldUnpaid: number;
  unknown: number;
  /** Paid rows a person should check. */
  check: number;
  /** Price of sessions held and never paid, cents. */
  heldUnpaidCents: number;
  /** Price of upcoming sessions not paid yet (orange and red), cents. */
  dueCents: number;
}

export function emptyTotals(): ReconTotals {
  return {
    sessions: 0,
    paid: 0,
    paidOnTime: 0,
    paidLate: 0,
    paidOther: 0,
    noCharge: 0,
    insurer: 0,
    inTime: 0,
    overdue: 0,
    heldUnpaid: 0,
    unknown: 0,
    check: 0,
    heldUnpaidCents: 0,
    dueCents: 0,
  };
}

export function addToTotals(totals: ReconTotals, row: ReconRow): ReconTotals {
  totals.sessions++;
  if (row.check) totals.check++;
  switch (row.status) {
    case "paid":
      totals.paid++;
      if (row.onTime === true) totals.paidOnTime++;
      else if (row.onTime === false) totals.paidLate++;
      else totals.paidOther++;
      break;
    case "no_charge":
      totals.noCharge++;
      break;
    case "insurer":
      totals.insurer++;
      break;
    case "in_time":
      totals.inTime++;
      totals.dueCents += row.priceCents ?? 0;
      break;
    case "overdue":
      totals.overdue++;
      totals.dueCents += row.priceCents ?? 0;
      break;
    case "held_unpaid":
      totals.heldUnpaid++;
      totals.heldUnpaidCents += row.priceCents ?? 0;
      break;
    case "unknown":
      totals.unknown++;
      break;
  }
  return totals;
}

export function totalsOf(rows: ReconRow[]): ReconTotals {
  return rows.reduce(addToTotals, emptyTotals());
}

const dublinMonth = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit" });

/** "2026-12" for a time, in Dublin. */
export function monthOf(ms: number): string {
  return dublinMonth.format(new Date(ms)).slice(0, 7);
}

/** The `count` months up to and including `lastMonth` ("2026-12"), oldest first. */
export function monthsUpTo(lastMonth: string, count: number): string[] {
  const [year, month] = lastMonth.split("-").map(Number);
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

export interface MonthTotals extends ReconTotals {
  month: string;
}

/** Totals for each month (by session date, Dublin), oldest first. */
export function monthlyTotals(rows: ReconRow[], months: string[]): MonthTotals[] {
  const byMonth = new Map(months.map((month) => [month, { month, ...emptyTotals() }]));
  for (const row of rows) {
    const totals = byMonth.get(monthOf(row.at));
    if (totals) addToTotals(totals, row);
  }
  return months.map((month) => byMonth.get(month)!);
}

// ---------------------------------------------------------------------------
// The edge function's answer
// ---------------------------------------------------------------------------

export interface ReconFreshness {
  /** Acuity copy last refreshed. */
  acuityAt: string | null;
  /** Stripe copy last refreshed (30-minute refresh or full run, whichever is later). */
  stripeAt: string | null;
  /** Payment fields are filled for sessions from this date on; null when the refill is done. */
  acuityFilledFrom: string | null;
  stripeFilledFrom: string | null;
}

export interface ReconciliationResponse {
  generatedAt: string;
  /** Sessions from this date (inclusive, Dublin)… */
  from: string;
  /** …to this one. */
  to: string;
  rows: ReconRow[];
  months: MonthTotals[];
  freshness: ReconFreshness;
  /** Stripe payments in the period with no email, which can't be matched to a client. */
  paymentsWithoutEmail: number;
}

/** "€95" / "€1,234.50". */
export function euros(cents: number): string {
  const value = cents / 100;
  return `€${value.toLocaleString("en-IE", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
