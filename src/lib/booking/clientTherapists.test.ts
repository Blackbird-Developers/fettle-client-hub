import { describe, expect, it } from "vitest";
import {
  CARE_TEAM_CALENDAR_IDS,
  clientTherapists,
  isTherapistAppointment,
  therapistSessions,
} from "./clientTherapists";

// Synthetic calendars and names only.
const THERAPIST_A = 5000001;
const THERAPIST_B = 5000002;
const [CARE_ONE, CARE_TWO] = [...CARE_TEAM_CALENDAR_IDS];

const appt = (calendarID: number, type: string, canceled = false, calendar = `Calendar ${calendarID}`) => ({
  calendarID,
  calendar,
  type,
  canceled,
});

describe("isTherapistAppointment", () => {
  it("counts therapy sessions, paid introductory calls, assessments and psychiatry", () => {
    for (const type of [
      "Individual Session with Therapist A",
      "Couple's Therapy Session with Therapist A",
      "Youth Therapy - Individual Session with Therapist A",
      "Laya Healthcare Therapy",
      "Introductory Call with Therapist A",
      "Therapist Introductory Call",
      "Adult ADHD Assessment",
      "Initial Psychiatry Consultation",
    ]) {
      expect(isTherapistAppointment(appt(THERAPIST_A, type)), type).toBe(true);
    }
  });

  it("leaves out free consultations and care calls on any calendar", () => {
    for (const type of [
      "Let's Talk - Finding your Path",
      "Let's Talk - Finding your Path (Courtney)",
      "Fettle Introduction Chat",
      "Fettle After session care call",
      "Fettle Care Call",
      "Internal Call - Care Team",
      "Therapist Matching Service",
    ]) {
      expect(isTherapistAppointment(appt(THERAPIST_A, type)), type).toBe(false);
    }
  });

  it("leaves out unrecognised types", () => {
    expect(isTherapistAppointment(appt(THERAPIST_A, "Talk with Alex"))).toBe(false);
    expect(isTherapistAppointment(appt(THERAPIST_A, ""))).toBe(false);
    expect(isTherapistAppointment({ calendarID: THERAPIST_A })).toBe(false);
  });

  it("never counts the care team's calendars, even for a type that reads like therapy", () => {
    expect(isTherapistAppointment(appt(CARE_ONE, "Check-in session"))).toBe(false);
    expect(isTherapistAppointment(appt(CARE_TWO, "Individual Session with Someone"))).toBe(false);
    // Acuity IDs can arrive as strings.
    expect(isTherapistAppointment({ calendarID: String(CARE_ONE), type: "Individual Session" })).toBe(false);
  });
});

describe("therapistSessions", () => {
  it("keeps booked and past therapist sessions and drops cancelled ones and care calls", () => {
    const kept = appt(THERAPIST_A, "Individual Session with Therapist A");
    const result = therapistSessions([
      kept,
      appt(THERAPIST_A, "Individual Session with Therapist A", true),
      appt(CARE_ONE, "Let's Talk - Finding your Path"),
      appt(CARE_TWO, "Fettle After session care call"),
    ]);
    expect(result).toEqual([kept]);
  });
});

describe("clientTherapists", () => {
  it("lists only therapists, with care calls left out of the counts, most sessions first", () => {
    const result = clientTherapists([
      appt(THERAPIST_A, "Individual Session with Therapist A", false, "Therapist A"),
      appt(THERAPIST_B, "Individual Session with Therapist B", false, "Therapist B"),
      appt(THERAPIST_B, "Individual Session with Therapist B", false, "Therapist B"),
      appt(THERAPIST_B, "Individual Session with Therapist B", true, "Therapist B"),
      appt(CARE_ONE, "Let's Talk - Finding your Path", false, "Care Team One"),
      appt(CARE_TWO, "Fettle After session care call", false, "Care Team Two"),
      appt(CARE_TWO, "Fettle After session care call", false, "Care Team Two"),
    ]);
    expect(result).toEqual([
      { id: THERAPIST_B, name: "Therapist B", count: 2 },
      { id: THERAPIST_A, name: "Therapist A", count: 1 },
    ]);
  });

  it("is empty for a client whose only appointment was a care call", () => {
    expect(clientTherapists([appt(CARE_ONE, "Let's Talk - Finding your Path")])).toEqual([]);
    expect(clientTherapists([appt(CARE_ONE, "Talk with Alex")])).toEqual([]);
    expect(clientTherapists([])).toEqual([]);
  });

  it("does not count a care call with a therapist as a session together", () => {
    const result = clientTherapists([
      appt(THERAPIST_A, "Individual Session with Therapist A", false, "Therapist A"),
      appt(THERAPIST_A, "Let's Talk - Finding your Path", false, "Therapist A"),
    ]);
    expect(result).toEqual([{ id: THERAPIST_A, name: "Therapist A", count: 1 }]);
  });
});
