import { describe, expect, it } from "vitest";
import { type LiveAppointment, DEFAULT_MINUTES, buildLiveSessions, sessionMinutes } from "./logic.ts";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const at = (time: string) => Date.parse(time);
let nextId = 1;
const appt = (datetime: string, patch: Partial<LiveAppointment> = {}): LiveAppointment => ({
  id: nextId++,
  firstName: "Ann",
  lastName: "Archer",
  email: "ann@example.com",
  phone: "087 000 0001",
  datetime,
  type: "Individual Therapy Session",
  calendar: "Sample Therapist",
  calendarID: 1,
  canceled: false,
  certificate: null,
  duration: "50",
  ...patch,
});
const none = new Map<string, number>();

describe("buildLiveSessions", () => {
  it("works out the end from the booked length", () => {
    const [s] = buildLiveSessions([appt("2026-12-16T11:30:00+0000", { duration: "60" })], none, NOW);
    expect(s.startsAt).toBe(at("2026-12-16T11:30:00Z"));
    expect(s.endsAt).toBe(at("2026-12-16T12:30:00Z"));
    expect(s).toMatchObject({ name: "Ann Archer", email: "ann@example.com", therapist: "Sample Therapist", kind: "therapy" });
  });

  it("keeps sessions that ended in the last 24 hours or start in the next 3, and drops the rest", () => {
    const ids = buildLiveSessions(
      [
        appt("2026-12-15T11:09:00Z", { id: 901, email: "a@example.com" }), // ended 11:59 yesterday
        appt("2026-12-15T11:11:00Z", { id: 902, email: "b@example.com" }), // ended 12:01 yesterday
        appt("2026-12-16T15:00:00Z", { id: 903, email: "c@example.com" }),
        appt("2026-12-16T15:01:00Z", { id: 904, email: "d@example.com" }),
      ],
      none,
      NOW
    ).map((s) => s.id);
    expect(ids).toEqual([902, 903]);
  });

  it("finds the client's next session, matching emails whatever their case", () => {
    const [s] = buildLiveSessions(
      [
        appt("2026-12-23T10:00:00Z", { email: "ANN@example.com " }),
        appt("2026-12-30T10:00:00Z"),
        appt("2026-12-16T11:00:00Z"),
      ],
      none,
      NOW
    );
    expect(s.nextAt).toBe(at("2026-12-23T10:00:00Z"));
  });

  it("doesn't count a cancelled booking, a care team call or someone else's session as the next one", () => {
    const [s] = buildLiveSessions(
      [
        appt("2026-12-16T11:00:00Z"),
        appt("2026-12-17T10:00:00Z", { canceled: true }),
        appt("2026-12-18T10:00:00Z", { type: "Fettle After session care call" }),
        appt("2026-12-18T11:00:00Z", { calendarID: 12862331 }),
        appt("2026-12-19T10:00:00Z", { email: "bo@example.com" }),
      ],
      none,
      NOW
    );
    expect(s.nextAt).toBeNull();
  });

  it("leaves free consultations and care calls off the page", () => {
    expect(
      buildLiveSessions(
        [appt("2026-12-16T11:50:00Z", { type: "Let's Talk" }), appt("2026-12-16T11:50:00Z", { type: "Fettle Care Call" })],
        none,
        NOW
      )
    ).toEqual([]);
  });

  it("numbers therapy sessions from the client's earlier ones", () => {
    const sessions = buildLiveSessions(
      [
        appt("2026-12-15T13:00:00Z"),
        appt("2026-12-16T11:30:00Z"),
        appt("2026-12-16T11:40:00Z", { email: "new@example.com" }),
        appt("2026-12-16T11:45:00Z", { email: "check@example.com", type: "Adult ADHD Assessment" }),
      ],
      new Map([["email:ann@example.com", 4]]),
      NOW
    );
    expect(sessions.map((s) => s.sessionNumber)).toEqual([5, 6, 1, null]);
    expect(sessions[3].kind).toBe("assessment");
  });

  it("leaves the number out when earlier sessions couldn't be read", () => {
    expect(buildLiveSessions([appt("2026-12-16T11:30:00Z")], null, NOW)[0].sessionNumber).toBeNull();
  });

  it("lists an appointment returned twice once, and notes a bundle code", () => {
    const one = appt("2026-12-16T11:30:00Z", { certificate: "SAMPLE1" });
    const sessions = buildLiveSessions([one, { ...one }], none, NOW);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ onBundle: true, nextAt: null });
  });
});

describe("sessionMinutes", () => {
  it("reads Acuity's text, and falls back when it's missing or zero", () => {
    expect(sessionMinutes("75")).toBe(75);
    expect(sessionMinutes(30)).toBe(30);
    for (const bad of [null, undefined, "", "0", "abc"]) expect(sessionMinutes(bad)).toBe(DEFAULT_MINUTES);
  });
});
