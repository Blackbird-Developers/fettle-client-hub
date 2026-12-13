import { describe, expect, it } from "vitest";
import {
  type TherapistSession,
  acuityCalendarEmails,
  dayLabel,
  dublinDate,
  formatTime,
  groupByDay,
  attendanceOptions,
  needsAttendance,
  otherLabels,
  joinState,
  rangeFor,
  sessionNumberLabel,
  sessionsForTab,
} from "./therapistArea";

function session(overrides: Partial<TherapistSession> = {}): TherapistSession {
  return {
    id: 1,
    start: "2026-12-14T10:00:00+0000",
    durationMinutes: 50,
    type: "Individual Therapy",
    canceled: false,
    client: { name: "Sam Example" },
    joinUrl: "https://zoom.us/j/1",
    intake: [],
    labels: [],
    sessionNumber: 1,
    nextSessionAt: null,
    attendance: null,
    commentCount: 0,
    ...overrides,
  };
}

describe("dates in Dublin time", () => {
  it("uses the Dublin date late at night in summer", () => {
    // 23:30 UTC on 30 June is 00:30 on 1 July in Dublin (UTC+1).
    expect(dublinDate(Date.parse("2026-06-30T23:30:00Z"))).toBe("2026-07-01");
  });
  it("builds tab ranges", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect(rangeFor("today", now)).toEqual({ from: "2026-12-13", to: "2026-12-13" });
    expect(rangeFor("upcoming", now)).toEqual({ from: "2026-12-14", to: "2027-01-10" });
    expect(rangeFor("past", now)).toEqual({ from: "2026-11-13", to: "2026-12-13" });
  });
  it("labels nearby days and formats times", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect(dayLabel("2026-12-13", now)).toBe("Today");
    expect(dayLabel("2026-12-14", now)).toBe("Tomorrow");
    expect(dayLabel("2026-12-12", now)).toBe("Yesterday");
    expect(dayLabel("2026-12-16", now)).toBe("Wednesday 16 December");
    expect(formatTime("2026-07-01T09:00:00+0000")).toBe("10:00");
  });
});

describe("sessionsForTab", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const early = session({ id: 1, start: "2026-12-14T09:00:00+0000" });
  const later = session({ id: 2, start: "2026-12-14T15:00:00+0000" });
  const running = session({ id: 3, start: "2026-12-14T11:30:00+0000" });

  it("lists past sessions newest first, finished ones only", () => {
    expect(sessionsForTab([early, later, running], "past", now).map((s) => s.id)).toEqual([1]);
  });
  it("lists today soonest first", () => {
    expect(sessionsForTab([later, early, running], "today", now).map((s) => s.id)).toEqual([1, 3, 2]);
  });
});

describe("joinState", () => {
  const start = Date.parse("2026-12-14T10:00:00Z");
  it("opens 15 minutes before and closes 30 minutes after the end", () => {
    expect(joinState(session(), start - 16 * 60_000)).toBe("too_early");
    expect(joinState(session(), start - 15 * 60_000)).toBe("open");
    expect(joinState(session(), start + 80 * 60_000)).toBe("open");
    expect(joinState(session(), start + 81 * 60_000)).toBe("ended");
  });
  it("reports cancelled and missing links first", () => {
    expect(joinState(session({ canceled: true }), start)).toBe("cancelled");
    expect(joinState(session({ joinUrl: null }), start)).toBe("no_link");
  });
});

describe("groupByDay", () => {
  it("groups by Dublin date in order", () => {
    const now = Date.parse("2026-12-14T08:00:00Z");
    const groups = groupByDay(
      [
        session({ id: 1, start: "2026-12-14T09:00:00+0000" }),
        session({ id: 2, start: "2026-12-14T17:00:00+0000" }),
        session({ id: 3, start: "2026-12-15T09:00:00+0000" }),
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.sessions.map((s) => s.id)])).toEqual([
      ["Today", [1, 2]],
      ["Tomorrow", [3]],
    ]);
  });
});

describe("labels", () => {
  it("describes the session number", () => {
    expect(sessionNumberLabel(1)).toBe("First session");
    expect(sessionNumberLabel(4)).toBe("Session 4 together");
  });
  it("keeps the care team's other labels and drops attendance ones", () => {
    expect(otherLabels(["NO SHOW", "Completed", "Card Declined", "late cancel", "Therapist noshow"])).toEqual(["Card Declined", "Therapist noshow"]);
  });
});

describe("attendance", () => {
  const start = Date.parse("2026-12-14T10:00:00Z");

  it("flags finished sessions that nobody has marked", () => {
    expect(needsAttendance(session(), start + 30 * 60_000)).toBe(false);
    expect(needsAttendance(session(), start + 60 * 60_000)).toBe(true);
    expect(needsAttendance(session({ canceled: true }), start + 60 * 60_000)).toBe(false);
    expect(
      needsAttendance(session({ attendance: { status: "attended", source: "hub", markedAt: null, acuitySync: "synced", keptLabel: null } }), start + 60 * 60_000),
    ).toBe(false);
  });

  it("offers late cancellation before the session and the rest once it starts", () => {
    const before = attendanceOptions(session(), start - 2 * 3_600_000);
    expect(before.map((o) => [o.status, o.blocked === null])).toEqual([
      ["attended", false],
      ["no_show", false],
      ["late_cancel", true],
    ]);
    expect(attendanceOptions(session(), start + 60_000).every((o) => o.blocked === null)).toBe(true);
  });
});

describe("acuityCalendarEmails", () => {
  it("splits a calendar email field that holds several addresses", () => {
    expect(acuityCalendarEmails("Jane.Doe@Example.com, jane@clinic.ie, team@clinic.ie")).toEqual([
      "jane.doe@example.com",
      "jane@clinic.ie",
      "team@clinic.ie",
    ]);
  });

  it("accepts semicolons and spaces, drops repeats and anything that isn't an address", () => {
    expect(acuityCalendarEmails(" jane@clinic.ie;JANE@clinic.ie  not-an-email ; sam@clinic.ie ")).toEqual([
      "jane@clinic.ie",
      "sam@clinic.ie",
    ]);
  });

  it("returns one address as it is, and nothing for an empty field", () => {
    expect(acuityCalendarEmails("jane@clinic.ie")).toEqual(["jane@clinic.ie"]);
    expect(acuityCalendarEmails("")).toEqual([]);
    expect(acuityCalendarEmails(null)).toEqual([]);
    expect(acuityCalendarEmails(undefined)).toEqual([]);
  });
});
