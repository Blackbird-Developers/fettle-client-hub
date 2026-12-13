import { describe, expect, it } from "vitest";
import {
  type MirrorSessionRow,
  type PortalAcuityAppointment,
  buildClientHistory,
  buildSchedule,
  intakeForms,
  isValidCustomerKey,
  joinUrl,
  parseRange,
  shiftDate,
} from "./logic.ts";

const CAL = 111;

function appt(overrides: Partial<PortalAcuityAppointment> = {}): PortalAcuityAppointment {
  return {
    id: 1,
    firstName: "Sam",
    lastName: "Example",
    email: "Sam@Example.com",
    phone: "087 000 0000",
    datetime: "2026-12-14T10:00:00+0000",
    type: "Individual Therapy",
    calendarID: CAL,
    canceled: false,
    duration: "50",
    location: "https://zoom.us/j/123",
    labels: [],
    forms: [],
    ...overrides,
  };
}

function row(overrides: Partial<MirrorSessionRow> = {}): MirrorSessionRow {
  return {
    id: 100,
    customer_key: "email:sam@example.com",
    datetime: "2026-11-01T10:00:00+00:00",
    canceled: false,
    kind: "therapy",
    type: "Individual Therapy",
    first_name: "Sam",
    last_name: "Example",
    email: "sam@example.com",
    phone: null,
    ...overrides,
  };
}

describe("parseRange", () => {
  it("accepts a valid range", () => {
    expect(parseRange("2026-12-01", "2026-12-31")).toEqual({ ok: true, from: "2026-12-01", to: "2026-12-31" });
  });
  it("rejects bad dates, reversed and too-long ranges", () => {
    expect(parseRange("2026-12-1", "2026-12-31").ok).toBe(false);
    expect(parseRange("2026-02-30", "2026-03-01").ok).toBe(false);
    expect(parseRange("2026-12-31", "2026-12-01").ok).toBe(false);
    expect(parseRange("2026-01-01", "2026-04-01").ok).toBe(false);
    expect(parseRange(null, "2026-12-01").ok).toBe(false);
  });
  it("shifts dates across months", () => {
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("joinUrl", () => {
  it("prefers the calendar location", () => {
    expect(joinUrl(appt({ location: "Zoom: https://zoom.us/j/999", formsText: "https://meet.google.com/x" }))).toBe(
      "https://zoom.us/j/999",
    );
  });
  it("falls back to a link in the form answers and trims trailing punctuation", () => {
    expect(joinUrl(appt({ location: "Online", formsText: "Your link is https://meet.google.com/abc-def." }))).toBe(
      "https://meet.google.com/abc-def",
    );
  });
  it("is null when there is no link", () => {
    expect(joinUrl(appt({ location: "", formsText: null }))).toBeNull();
  });
});

describe("intakeForms", () => {
  it("keeps non-empty answers grouped by form", () => {
    const forms = intakeForms(
      appt({
        forms: [
          { name: "Intake", values: [{ name: "What brings you here?", value: " Work stress " }, { name: "Empty", value: "  " }] },
          { name: "Blank form", values: [{ name: "Q", value: "" }] },
          { name: "", values: [{ name: "", value: "Yes" }] },
        ],
      }),
    );
    expect(forms).toEqual([
      { name: "Intake", fields: [{ label: "What brings you here?", value: "Work stress" }] },
      { name: "Booking form", fields: [{ label: "Question", value: "Yes" }] },
    ]);
  });
});

describe("buildSchedule", () => {
  const base = { calendarId: CAL, calendarName: "Dr Example", from: "2026-12-14", to: "2026-12-20" };

  it("drops bookings from other calendars", () => {
    const result = buildSchedule({
      ...base,
      live: [appt({ id: 1 }), appt({ id: 2, calendarID: 222 })],
      mirrorRows: [],
    });
    expect(result.sessions.map((s) => s.id)).toEqual([1]);
  });

  it("numbers sessions from the mirror history and finds the next booking", () => {
    const result = buildSchedule({
      ...base,
      live: [
        appt({ id: 3, datetime: "2026-12-14T10:00:00+0000" }),
        appt({ id: 4, datetime: "2026-12-18T10:00:00+0000" }),
      ],
      mirrorRows: [
        row({ id: 1, datetime: "2026-11-01T10:00:00+00:00" }),
        row({ id: 2, datetime: "2026-11-08T10:00:00+00:00" }),
        row({ id: 9, datetime: "2026-11-09T10:00:00+00:00", canceled: true }),
        row({ id: 8, datetime: "2026-11-10T10:00:00+00:00", kind: "excluded" }),
        row({ id: 3, datetime: "2026-12-14T10:00:00+00:00" }),
      ],
    });
    const [first, second] = result.sessions;
    expect(first.sessionNumber).toBe(3);
    expect(first.nextSessionAt).toBe("2026-12-18T10:00:00.000Z");
    expect(second.sessionNumber).toBe(4);
    expect(second.nextSessionAt).toBeNull();
  });

  it("treats a client with no history as a first session", () => {
    const result = buildSchedule({ ...base, live: [appt({ email: "new@example.com" })], mirrorRows: [row()] });
    expect(result.sessions[0].sessionNumber).toBe(1);
  });

  it("maps client details, labels, duration and cancellations", () => {
    const result = buildSchedule({
      ...base,
      live: [
        appt({
          id: 5,
          canceled: true,
          labels: [{ id: 1, name: "No Show " }],
          duration: "60",
          firstName: " ",
          lastName: "",
          phone: "",
        }),
      ],
      mirrorRows: [],
    });
    const session = result.sessions[0];
    expect(session.canceled).toBe(true);
    expect(session.labels).toEqual(["No Show"]);
    expect(session.durationMinutes).toBe(60);
    expect(session.client).toEqual({ key: "email:sam@example.com", name: "Client", email: "Sam@Example.com", phone: null });
  });

  it("sorts by start time and removes duplicates", () => {
    const result = buildSchedule({
      ...base,
      live: [
        appt({ id: 7, datetime: "2026-12-16T09:00:00+0000" }),
        appt({ id: 6, datetime: "2026-12-15T09:00:00+0000" }),
        appt({ id: 7, datetime: "2026-12-16T09:00:00+0000" }),
      ],
      mirrorRows: [],
    });
    expect(result.sessions.map((s) => s.id)).toEqual([6, 7]);
  });
});

describe("buildClientHistory", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");

  it("counts completed and upcoming sessions, newest first", () => {
    const history = buildClientHistory(
      [
        row({ id: 1, datetime: "2026-11-01T10:00:00+00:00" }),
        row({ id: 2, datetime: "2026-12-01T10:00:00+00:00", canceled: true }),
        row({ id: 3, datetime: "2026-12-20T10:00:00+00:00", phone: "0870000000" }),
        row({ id: 4, datetime: "2026-12-21T10:00:00+00:00", customer_key: "email:other@example.com" }),
        row({ id: 5, datetime: "2026-11-05T10:00:00+00:00", kind: "excluded" }),
      ],
      "email:sam@example.com",
      now,
    );
    expect(history?.completed).toBe(1);
    expect(history?.upcoming).toBe(1);
    expect(history?.sessions.map((s) => s.id)).toEqual([3, 2, 1]);
    expect(history?.client.phone).toBe("0870000000");
  });

  it("is null when the client has no sessions on this calendar", () => {
    expect(buildClientHistory([row()], "email:nobody@example.com", now)).toBeNull();
  });
});

describe("isValidCustomerKey", () => {
  it("accepts mirror keys only", () => {
    expect(isValidCustomerKey("email:sam@example.com")).toBe(true);
    expect(isValidCustomerKey("phone:353870000000")).toBe(true);
    expect(isValidCustomerKey("sam@example.com")).toBe(false);
    expect(isValidCustomerKey("email:")).toBe(false);
    expect(isValidCustomerKey(null)).toBe(false);
  });
});
