import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_LABELS,
  COMMENT_MAX,
  attendanceBlocked,
  attendanceNotice,
  cleanComment,
  commentNotice,
  isAttendanceLabel,
  labelApplied,
  parsePortalRequest,
  planLabelChange,
  sessionAttendance,
  statusFromAcuity,
  toComments,
} from "./attendance.ts";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-14T10:00:00Z");

describe("statusFromAcuity", () => {
  it("reads the care team's labels by id and by name", () => {
    expect(statusFromAcuity([{ id: 4872645, name: "Completed" }])).toBe("attended");
    expect(statusFromAcuity([{ id: 4872644, name: "Checked In" }])).toBe("attended");
    expect(statusFromAcuity([{ id: 1, name: "No-Show" }])).toBe("no_show");
    expect(statusFromAcuity([{ id: 2, name: " late  cancel " }])).toBe("late_cancel");
  });

  it("ignores other labels, including a therapist no-show", () => {
    expect(statusFromAcuity([{ id: 12987889, name: "Card Declined" }])).toBeNull();
    expect(statusFromAcuity([{ id: 9981176, name: "Therapist noshow" }])).toBeNull();
    expect(isAttendanceLabel("Therapist noshow")).toBe(false);
    expect(isAttendanceLabel("NO SHOW")).toBe(true);
  });

  it("falls back to Acuity's own no-show flag", () => {
    expect(statusFromAcuity([], true)).toBe("no_show");
    expect(statusFromAcuity(null, false)).toBeNull();
  });
});

describe("sessionAttendance", () => {
  it("prefers what the therapist marked in the hub", () => {
    const row = { appointment_id: 1, status: "attended", marked_at: "2026-12-14T11:00:00Z", acuity_sync: "kept_label", acuity_kept_label: "Card Declined" };
    expect(sessionAttendance(row, [{ id: 8603562, name: "NO SHOW" }])).toEqual({
      status: "attended",
      source: "hub",
      markedAt: "2026-12-14T11:00:00Z",
      acuitySync: "kept_label",
      keptLabel: "Card Declined",
    });
  });

  it("otherwise shows the Acuity label, or nothing", () => {
    expect(sessionAttendance(undefined, [{ id: 8603562, name: "NO SHOW" }])?.source).toBe("acuity");
    expect(sessionAttendance(undefined, [])).toBeNull();
  });
});

describe("attendanceBlocked", () => {
  it("allows attended and no-show once the session has started", () => {
    expect(attendanceBlocked("attended", { startMs: START, nowMs: START - 60_000, canceled: false })).toMatch(/once the session has started/);
    expect(attendanceBlocked("attended", { startMs: START, nowMs: START + 60_000, canceled: false })).toBeNull();
    expect(attendanceBlocked("no_show", { startMs: START, nowMs: START + HOUR, canceled: false })).toBeNull();
  });

  it("allows a late cancellation from 24 hours before", () => {
    expect(attendanceBlocked("late_cancel", { startMs: START, nowMs: START - 25 * HOUR, canceled: false })).toMatch(/24 hours/);
    expect(attendanceBlocked("late_cancel", { startMs: START, nowMs: START - 23 * HOUR, canceled: false })).toBeNull();
  });

  it("never marks a cancelled booking as attended, but allows a no-show on it", () => {
    expect(attendanceBlocked("attended", { startMs: START, nowMs: START + HOUR, canceled: true })).toMatch(/cancelled/);
    expect(attendanceBlocked("no_show", { startMs: START, nowMs: START + HOUR, canceled: true })).toBeNull();
  });

  it("stops after 60 days", () => {
    expect(attendanceBlocked("attended", { startMs: START, nowMs: START + 61 * 24 * HOUR, canceled: false })).toMatch(/60 days/);
  });
});

describe("planLabelChange", () => {
  it("sets the label on an unlabelled booking or replaces an attendance label", () => {
    expect(planLabelChange([], "no_show")).toEqual({ kind: "set", labelId: ATTENDANCE_LABELS.no_show.id });
    expect(planLabelChange([{ id: 4872645, name: "Completed" }], "no_show")).toEqual({ kind: "set", labelId: 8603562 });
    expect(planLabelChange([{ id: 4872644, name: "Checked In" }], "attended")).toEqual({ kind: "set", labelId: 4872645 });
  });

  it("leaves the label alone when it already says so", () => {
    expect(planLabelChange([{ id: 8695184, name: "late cancel" }], "late_cancel")).toEqual({ kind: "unchanged" });
  });

  it("keeps the care team's other labels", () => {
    expect(planLabelChange([{ id: 12987889, name: "Card Declined" }], "attended")).toEqual({ kind: "keep", label: "Card Declined" });
    expect(planLabelChange([{ id: 23047490, name: "Booked in " }], "no_show")).toEqual({ kind: "keep", label: "Booked in" });
  });
});

describe("labelApplied", () => {
  it("checks Acuity's reply for the label", () => {
    expect(labelApplied({ labels: [{ id: 8603562, name: "NO SHOW" }] }, 8603562)).toBe(true);
    expect(labelApplied({ labels: [] }, 8603562)).toBe(false);
    expect(labelApplied(null, 8603562)).toBe(false);
  });
});

describe("cleanComment", () => {
  it("trims and tidies blank lines", () => {
    expect(cleanComment("  Moving to fortnightly.\r\n\r\n\r\n\r\nCan you update?  ")).toEqual({ ok: true, text: "Moving to fortnightly.\n\nCan you update?" });
  });

  it("refuses empty and over-long notes", () => {
    expect(cleanComment("   ").ok).toBe(false);
    expect(cleanComment(42).ok).toBe(false);
    expect(cleanComment("x".repeat(COMMENT_MAX + 1))).toEqual({ ok: false, error: "Notes can be up to 1000 characters." });
  });
});

describe("parsePortalRequest", () => {
  it("accepts the three actions", () => {
    expect(parsePortalRequest({ action: "attendance", appointmentId: "123", status: "no_show" })).toEqual({
      ok: true,
      request: { action: "attendance", appointmentId: 123, status: "no_show" },
    });
    expect(parsePortalRequest({ action: "comment", appointmentId: 5, body: " Hi " })).toEqual({
      ok: true,
      request: { action: "comment", appointmentId: 5, body: "Hi" },
    });
    expect(parsePortalRequest({ action: "delete-comment", commentId: "0b6f0a52-9a7e-4f43-9c39-3d1c1c1e6a10" }).ok).toBe(true);
  });

  it("refuses clearing, bad ids and unknown actions", () => {
    expect(parsePortalRequest({ action: "attendance", appointmentId: 1, status: null }).ok).toBe(false);
    expect(parsePortalRequest({ action: "attendance", appointmentId: -1, status: "attended" }).ok).toBe(false);
    expect(parsePortalRequest({ action: "delete-comment", commentId: "1; drop" }).ok).toBe(false);
    expect(parsePortalRequest({ action: "approve" }).ok).toBe(false);
    expect(parsePortalRequest(null).ok).toBe(false);
  });
});

describe("notices for the care team", () => {
  const context = {
    appointmentId: 77,
    calendarId: 9,
    therapist: "Sam Therapist",
    clientName: "Jo Client",
    clientEmail: "jo@example.com",
    sessionStart: "2026-12-14T10:00:00+0000",
  };

  it("tells the care team about a no-show, with what happened to the label", () => {
    const notice = attendanceNotice({ ...context, status: "no_show", acuitySync: "kept_label", keptLabel: "Card Declined" });
    expect(notice?.title).toBe("No-show: Jo Client with Sam Therapist");
    expect(notice?.body).toBe("Sam Therapist marked Jo Client's session on Mon 14 Dec, 10:00 as a no-show.");
    expect(notice?.dedupe_key).toBe("therapist_attendance:77:no_show");
    expect(notice?.details.acuityLabel).toBe('Not changed: the booking keeps its "Card Declined" label');
  });

  it("stays quiet about attended sessions", () => {
    expect(attendanceNotice({ ...context, status: "attended", acuitySync: "synced", keptLabel: null })).toBeNull();
  });

  it("passes a note on in full", () => {
    const notice = commentNotice({ ...context, commentId: "c1", body: "Wants evenings from January." });
    expect(notice.title).toBe("Note from Sam Therapist about Jo Client");
    expect(notice.body).toBe("Wants evenings from January.");
    expect(notice.dedupe_key).toBe("therapist_comment:c1");
  });
});

describe("toComments", () => {
  it("lists newest first and marks the caller's own", () => {
    const comments = toComments(
      [
        { id: "a", appointment_id: 1, session_start: null, author_id: "me", body: "Older", created_at: "2026-12-01T10:00:00Z" },
        { id: "b", appointment_id: 2, session_start: null, author_id: "someone", body: "Newer", created_at: "2026-12-02T10:00:00Z" },
      ],
      "me",
    );
    expect(comments.map((c) => [c.id, c.mine])).toEqual([
      ["b", false],
      ["a", true],
    ]);
  });
});
