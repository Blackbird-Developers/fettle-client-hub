// therapist-portal logic: turns one therapist's Acuity bookings into the
// views the therapist area shows. Pure functions only (tested in
// logic.test.ts); index.ts does the fetching and the access checks.
//
// PRIVACY: these views hold client names and booking form answers. They go
// only to the therapist whose calendar the booking is on. Never log them.
// Client email addresses and phone numbers never leave the server: not as
// fields, not inside form answers and not inside an ID. Therapists reach a
// client through the care team (decided 13 Dec 2026).

import {
  type AcuityAppointment,
  customerKey,
} from "../admin-customer-insights/logic.ts";
import { type AttendanceRow, type SessionAttendance, sessionAttendance } from "./attendance.ts";

/** A booking as Acuity returns it with forms included. */
export interface PortalAcuityAppointment extends AcuityAppointment {
  /** Length in minutes. Acuity sends a string such as "50". */
  duration?: string | number | null;
  /** Calendar location; usually the video room link. */
  location?: string | null;
  /** All form answers as plain text. */
  formsText?: string | null;
  /** On a cancelled booking: true when an admin cancelled it as a no-show. */
  noShow?: boolean | null;
  forms?:
    | {
      id?: number | null;
      name?: string | null;
      values?: { fieldID?: number | null; name?: string | null; value?: string | null }[] | null;
    }[]
    | null;
}

/** A row of the acuity_appointments mirror, as index.ts selects it. */
export interface MirrorSessionRow {
  id: number;
  customer_key: string;
  datetime: string;
  canceled: boolean;
  kind: string;
  type: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

export interface IntakeField {
  label: string;
  value: string;
}

export interface IntakeForm {
  name: string;
  fields: IntakeField[];
}

/** What a therapist sees about a client: their name. No contact details, and
 *  no key built from them. */
export interface TherapistClient {
  name: string;
}

export interface TherapistSession {
  id: number;
  /** ISO start time with offset, as Acuity sends it. */
  start: string;
  durationMinutes: number | null;
  type: string;
  canceled: boolean;
  client: TherapistClient;
  /** Video link from the calendar location or the form answers. */
  joinUrl: string | null;
  intake: IntakeForm[];
  /** Acuity label names, e.g. "No Show". */
  labels: string[];
  /** This booking's number with this therapist: 1 is their first session. */
  sessionNumber: number;
  /** The client's next booked session with this therapist after this one. */
  nextSessionAt: string | null;
  /** Marked here by the therapist, else read from the Acuity label. */
  attendance: SessionAttendance | null;
  /** Notes for the care team written from this booking. */
  commentCount: number;
}

export interface ScheduleResponse {
  calendarName: string | null;
  from: string;
  to: string;
  sessions: TherapistSession[];
}

export interface ClientHistoryEntry {
  id: number;
  start: string;
  type: string;
  canceled: boolean;
}

export interface ClientHistoryResponse {
  client: TherapistClient;
  /** Past non-cancelled sessions with this therapist. */
  completed: number;
  /** Booked sessions still to come with this therapist. */
  upcoming: number;
  /** Newest first, cancelled ones included. */
  sessions: ClientHistoryEntry[];
}

/** Longest range one schedule request may cover. */
export const MAX_RANGE_DAYS = 62;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function dateMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function isValidDate(value: string | null | undefined): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const ms = dateMs(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** Checks a from/to pair of YYYY-MM-DD dates. */
export function parseRange(
  from: string | null | undefined,
  to: string | null | undefined,
): { ok: true; from: string; to: string } | { ok: false; error: string } {
  if (!isValidDate(from) || !isValidDate(to)) {
    return { ok: false, error: "from and to must be dates (YYYY-MM-DD)." };
  }
  const days = (dateMs(to) - dateMs(from)) / DAY_MS;
  if (days < 0) return { ok: false, error: "from must not be after to." };
  if (days > MAX_RANGE_DAYS) {
    return { ok: false, error: `Ask for ${MAX_RANGE_DAYS} days or fewer at a time.` };
  }
  return { ok: true, from, to };
}

/** Adds days to a YYYY-MM-DD date. */
export function shiftDate(date: string, days: number): string {
  return new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

const URL_RE = /https?:\/\/[^\s<>"']+/;

function firstUrl(text: string | null | undefined): string | null {
  const match = (text ?? "").match(URL_RE);
  if (!match) return null;
  // Drop punctuation that ends the sentence rather than the link.
  return match[0].replace(/[.,;:!?)\]]+$/, "");
}

/** The session's video link: calendar location first, then the form answers,
 *  the same order the client Sessions page uses. */
export function joinUrl(appt: PortalAcuityAppointment): string | null {
  return firstUrl(appt.location) ?? firstUrl(appt.formsText);
}

/** Questions that ask for contact details. Their answers are left out. */
const CONTACT_QUESTIONS = [
  /e-?mail/i,
  /\b(phone|mobile|telephone|landline|cell|whats ?app)\b.*\b(number|no\b)/i,
  /^\s*(tel|telephone|phone|mobile|mobile phone|cell)\b\W*$/i,
  /\bcontact (number|details|info)/i,
  /\b(emergency contact|next of kin)\b/i,
  /\b(home|postal|street|your|current|full) address\b/i,
  /^\s*address\b/i,
  /\b(eircode|post ?code|zip ?code)\b/i,
];

export function isContactQuestion(label: string): boolean {
  return CONTACT_QUESTIONS.some((pattern) => pattern.test(label));
}

const URL_PART = /(https?:\/\/[^\s<>"']+)/;
const EMAIL = /[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[a-z]{2,}/gi;
// Runs of digits with the usual separators. Only runs of 9 or more digits are
// hidden, so dates ("2019-2021") and times stay.
const PHONE = /\+?\(?\d[\d ().-]{6,}\d/g;

/** Hides email addresses and phone numbers inside a form answer. Links are
 *  left alone, because video links carry long meeting numbers. */
export function hideContactDetails(text: string): string {
  return text
    .split(URL_PART)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
          .replace(EMAIL, "[email hidden]")
          .replace(PHONE, (match) => (match.replace(/\D/g, "").length >= 9 ? "[phone number hidden]" : match)),
    )
    .join("");
}

/** Non-empty form answers, grouped by form, without contact details. */
export function intakeForms(appt: PortalAcuityAppointment): IntakeForm[] {
  const forms: IntakeForm[] = [];
  for (const form of appt.forms ?? []) {
    const fields: IntakeField[] = [];
    for (const value of form.values ?? []) {
      const label = (value.name ?? "").trim() || "Question";
      if (isContactQuestion(label)) continue;
      const text = hideContactDetails((value.value ?? "").trim());
      if (!text) continue;
      fields.push({ label, value: text });
    }
    if (fields.length > 0) {
      forms.push({ name: (form.name ?? "").trim() || "Booking form", fields });
    }
  }
  return forms;
}

export function clientName(first: string | null | undefined, last: string | null | undefined): string {
  return `${(first ?? "").trim()} ${(last ?? "").trim()}`.trim() || "Client";
}

export function durationMinutes(value: string | number | null | undefined): number | null {
  const n = typeof value === "number" ? value : Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Bookings that count as sessions in the numbering: not cancelled, not a
 *  care call or other excluded type. */
function countsAsSession(row: { canceled: boolean; kind: string }): boolean {
  return !row.canceled && row.kind !== "excluded";
}

interface TimelineEntry {
  id: number;
  ms: number;
}

/**
 * Each client's sessions with this therapist, oldest first. Built from the
 * mirror plus the live bookings, because a booking made in the last hour may
 * not be in the mirror yet.
 */
function buildTimelines(
  mirrorRows: MirrorSessionRow[],
  live: PortalAcuityAppointment[],
): Map<string, TimelineEntry[]> {
  const seen = new Set<number>();
  const timelines = new Map<string, TimelineEntry[]>();
  const add = (key: string, id: number, iso: string) => {
    if (seen.has(id)) return;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return;
    seen.add(id);
    const list = timelines.get(key) ?? [];
    list.push({ id, ms });
    timelines.set(key, list);
  };
  for (const row of mirrorRows) {
    if (countsAsSession(row)) add(row.customer_key, row.id, row.datetime);
  }
  for (const appt of live) {
    if (!appt.canceled) add(customerKey(appt), appt.id, appt.datetime);
  }
  for (const list of timelines.values()) list.sort((a, b) => a.ms - b.ms || a.id - b.id);
  return timelines;
}

/**
 * The therapist's schedule. Only bookings on `calendarId` are kept, as a
 * second check behind the calendar filter in the Acuity request.
 */
export function buildSchedule(input: {
  calendarId: number;
  calendarName: string | null;
  from: string;
  to: string;
  live: PortalAcuityAppointment[];
  mirrorRows: MirrorSessionRow[];
  /** session_attendance rows for these bookings. */
  attendance?: AttendanceRow[];
  /** One entry per note, by the booking it was written from. */
  commentAppointmentIds?: number[];
}): ScheduleResponse {
  const own = input.live.filter((appt) => Number(appt.calendarID) === input.calendarId);
  const attendanceById = new Map((input.attendance ?? []).map((row) => [Number(row.appointment_id), row]));
  const commentCounts = new Map<number, number>();
  for (const id of input.commentAppointmentIds ?? []) commentCounts.set(Number(id), (commentCounts.get(Number(id)) ?? 0) + 1);
  const timelines = buildTimelines(input.mirrorRows, own);
  const seen = new Set<number>();
  const sessions: TherapistSession[] = [];
  for (const appt of own) {
    if (seen.has(appt.id)) continue;
    seen.add(appt.id);
    const key = customerKey(appt);
    const startMs = Date.parse(appt.datetime);
    const timeline = timelines.get(key) ?? [];
    const before = timeline.filter((entry) => entry.ms < startMs || (entry.ms === startMs && entry.id < appt.id)).length;
    const next = timeline.find((entry) => entry.ms > startMs && entry.id !== appt.id);
    sessions.push({
      id: appt.id,
      start: appt.datetime,
      durationMinutes: durationMinutes(appt.duration),
      type: (appt.type ?? "").trim() || "Session",
      canceled: Boolean(appt.canceled),
      client: { name: clientName(appt.firstName, appt.lastName) },
      joinUrl: joinUrl(appt),
      intake: intakeForms(appt),
      labels: (appt.labels ?? []).map((label) => (label.name ?? "").trim()).filter(Boolean),
      sessionNumber: before + 1,
      nextSessionAt: next ? new Date(next.ms).toISOString() : null,
      attendance: sessionAttendance(attendanceById.get(appt.id), appt.labels, appt.noShow),
      commentCount: commentCounts.get(appt.id) ?? 0,
    });
  }
  sessions.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id - b.id);
  return { calendarName: input.calendarName, from: input.from, to: input.to, sessions };
}

/** One client's sessions with this therapist, from the mirror rows for that
 *  client on this calendar. Returns null when there are none. */
export function buildClientHistory(rows: MirrorSessionRow[], key: string, now: number): ClientHistoryResponse | null {
  const own = rows.filter((row) => row.customer_key === key && row.kind !== "excluded");
  if (own.length === 0) return null;
  const sorted = [...own].sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime) || b.id - a.id);
  const latest = sorted[0];
  let completed = 0;
  let upcoming = 0;
  for (const row of own) {
    if (row.canceled) continue;
    if (Date.parse(row.datetime) <= now) completed++;
    else upcoming++;
  }
  return {
    client: { name: clientName(latest.first_name, latest.last_name) },
    completed,
    upcoming,
    sessions: sorted.map((row) => ({
      id: row.id,
      start: row.datetime,
      type: (row.type ?? "").trim() || "Session",
      canceled: row.canceled,
    })),
  };
}

/** A booking ID from a request, or null. Requests name a booking rather than
 *  a client, so no client key (built from email or phone) reaches the browser. */
export function parseAppointmentId(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
