import { describe, expect, it } from "vitest";
import {
  type MirrorSessionRow,
  type PortalAcuityAppointment,
  buildClientHistory,
  buildSchedule,
  hideContactDetails,
  intakeForms,
  isContactQuestion,
  joinUrl,
  parseAppointmentId,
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

  it("leaves out contact questions and hides contact details in answers", () => {
    const forms = intakeForms(
      appt({
        forms: [
          {
            name: "Intake",
            values: [
              { name: "Email address", value: "sam@example.com" },
              { name: "Mobile number", value: "087 000 0000" },
              { name: "Phone", value: "0870000000" },
              { name: "Emergency contact", value: "Alex" },
              { name: "Eircode", value: "D02 X285" },
              { name: "What would you like to address in therapy?", value: "Sleep. Call me on +353 87 000 0000 or Sam@Example.com" },
              { name: "Video link", value: "https://zoom.us/j/12345678901" },
              { name: "When did this start?", value: "2019-2021" },
            ],
          },
        ],
      }),
    );
    expect(forms[0].fields).toEqual([
      { label: "What would you like to address in therapy?", value: "Sleep. Call me on [phone number hidden] or [email hidden]" },
      { label: "Video link", value: "https://zoom.us/j/12345678901" },
      { label: "When did this start?", value: "2019-2021" },
    ]);
  });
});

describe("isContactQuestion", () => {
  it("spots questions that ask for contact details", () => {
    for (const label of ["Email", "E-mail address", "Phone number", "Mobile no.", "Mobile:", "Your address", "Address line 1", "Next of kin", "Postcode", "WhatsApp number"]) {
      expect(isContactQuestion(label), label).toBe(true);
    }
    for (const label of ["What would you like to address?", "Would you prefer phone or video sessions?", "How did you hear about us?"]) {
      expect(isContactQuestion(label), label).toBe(false);
    }
  });
});

describe("hideContactDetails", () => {
  it("hides emails and phone numbers but keeps links, dates and short numbers", () => {
    expect(hideContactDetails("Ring 087-123-4567 or (01) 234 5678")).toBe("Ring [phone number hidden] or [phone number hidden]");
    expect(hideContactDetails("Mail jo.client+x@mail.example.ie please")).toBe("Mail [email hidden] please");
    expect(hideContactDetails("Join https://zoom.us/j/98765432101?pwd=abc at 10.30")).toBe("Join https://zoom.us/j/98765432101?pwd=abc at 10.30");
    expect(hideContactDetails("Since 12/03/2024, about 3 times a week")).toBe("Since 12/03/2024, about 3 times a week");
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
    expect(session.client).toEqual({ name: "Client" });
  });

  it("never sends the client's email or phone, even inside an ID", () => {
    const result = buildSchedule({
      ...base,
      live: [appt({ forms: [{ name: "Intake", values: [{ name: "Anything else?", value: "Text me on 087 000 0000" }] }] })],
      mirrorRows: [row()],
    });
    const sent = JSON.stringify(result).toLowerCase();
    expect(sent).not.toContain("sam@example.com");
    expect(sent).not.toContain("087 000 0000");
    expect(sent).not.toContain("email:");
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

  it("attaches attendance and note counts", () => {
    const result = buildSchedule({
      ...base,
      live: [
        appt({ id: 1 }),
        appt({ id: 2, datetime: "2026-12-15T10:00:00+0000", labels: [{ id: 8603562, name: "NO SHOW" }] }),
        appt({ id: 3, datetime: "2026-12-16T10:00:00+0000" }),
      ],
      mirrorRows: [],
      attendance: [{ appointment_id: 1, status: "attended", marked_at: "2026-12-14T11:00:00Z", acuity_sync: "synced", acuity_kept_label: null }],
      commentAppointmentIds: [1, 1, 3],
    });
    const byId = new Map(result.sessions.map((s) => [s.id, s]));
    expect(byId.get(1)?.attendance).toMatchObject({ status: "attended", source: "hub", acuitySync: "synced" });
    expect(byId.get(2)?.attendance).toMatchObject({ status: "no_show", source: "acuity" });
    expect(byId.get(3)?.attendance).toBeNull();
    expect([1, 2, 3].map((id) => byId.get(id)?.commentCount)).toEqual([2, 0, 1]);
  });
});

describe("buildClientHistory", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");

  it("counts completed and upcoming sessions, newest first", () => {
    const history = buildClientHistory(
      [
        row({ id: 1, datetime: "2026-11-01T10:00:00+00:00" }),
        row({ id: 2, datetime: "2026-12-01T10:00:00+00:00", canceled: true }),
        row({ id: 3, datetime: "2026-12-20T10:00:00+00:00" }),
        row({ id: 4, datetime: "2026-12-21T10:00:00+00:00", customer_key: "email:other@example.com" }),
        row({ id: 5, datetime: "2026-11-05T10:00:00+00:00", kind: "excluded" }),
      ],
      "email:sam@example.com",
      now,
    );
    expect(history?.completed).toBe(1);
    expect(history?.upcoming).toBe(1);
    expect(history?.sessions.map((s) => s.id)).toEqual([3, 2, 1]);
    expect(history?.client).toEqual({ name: "Sam Example" });
  });

  it("is null when the client has no sessions on this calendar", () => {
    expect(buildClientHistory([row()], "email:nobody@example.com", now)).toBeNull();
  });
});

describe("parseAppointmentId", () => {
  it("accepts booking IDs only", () => {
    expect(parseAppointmentId("1530948234")).toBe(1530948234);
    expect(parseAppointmentId("0")).toBeNull();
    expect(parseAppointmentId("12a")).toBeNull();
    expect(parseAppointmentId("email:sam@example.com")).toBeNull();
    expect(parseAppointmentId(null)).toBeNull();
  });
});
