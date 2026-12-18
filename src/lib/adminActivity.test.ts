import { describe, expect, it } from "vitest";
import { activityBounds, activityCustomer, describeActivity } from "./adminActivity";

const row = (action: string, details: Record<string, unknown> = {}) => ({ action, details });

describe("describeActivity", () => {
  it("describes sessions cancelled or moved from the Live page", () => {
    expect(
      describeActivity(
        row("appointment.cancelled", {
          session_at: "2026-12-18T15:00:00Z",
          therapist: "Sample Therapist",
          reason: "Not paid",
          client_emailed: true,
        })
      )
    ).toEqual({
      summary: "Cancelled a session on Fri, 18 Dec, 15:00 with Sample Therapist",
      detail: "Not paid · Acuity emailed the client",
    });
    expect(
      describeActivity(
        row("appointment.rescheduled", { session_at: "2026-12-18T15:00:00Z", new_at: "2026-12-19T10:00:00Z", client_emailed: false })
      )
    ).toEqual({ summary: "Moved a session from Fri, 18 Dec, 15:00 to Sat, 19 Dec, 10:00", detail: "Client not emailed" });
  });

  it("describes task completions, with No answer channels", () => {
    expect(describeActivity(row("task.completed", { kind: "bundle", outcome: "completed" })).summary).toBe(
      "Completed a Bundle task"
    );
    expect(
      describeActivity(row("task.completed", { kind: "progression", outcome: "no_answer", emailed: true, whatsapped: true }))
        .summary
    ).toBe("Completed a Progression task: No answer (emailed, WhatsApp sent)");
  });

  it("describes task edits", () => {
    expect(describeActivity(row("task.due_moved", { kind: "hot_lead", from: "2026-11-11", to: "2026-11-14" })).summary).toBe(
      "Moved a Hot lead task from 11 Nov to 14 Nov"
    );
    expect(describeActivity(row("task.note_edited", { kind: "bundle", from: null, to: "Ring Friday" }))).toEqual({
      summary: "Edited the note on a Bundle task",
      detail: "Ring Friday",
    });
    expect(describeActivity(row("task.note_edited", { kind: "bundle", from: "x", to: null })).summary).toBe(
      "Cleared the note on a Bundle task"
    );
    // History from before the log only has the length.
    expect(describeActivity(row("task.note_edited", { kind: "bundle", length: 21 }))).toEqual({
      summary: "Edited the note on a Bundle task",
      detail: null,
    });
    expect(describeActivity(row("task.reopened", { kind: "psychiatry" })).summary).toBe("Reopened a Psychiatry task");
  });

  it("describes contact outcomes with method, attempt and reasons", () => {
    expect(
      describeActivity(row("customer.outcome_logged", { outcome: "no_answer", method: "call", attempt_number: 2 })).summary
    ).toBe('Logged "No answer" (call, attempt 2)');
    expect(
      describeActivity(
        row("customer.outcome_logged", { outcome: "not_continuing", reasons: ["price", "other"], reason_other: "Moving", note: "Nice chat" })
      )
    ).toEqual({ summary: 'Logged "Not continuing"', detail: "Price, Other: Moving · Nice chat" });
    expect(describeActivity(row("customer.outcome_logged", { outcome: "cleared" })).summary).toBe(
      "Cleared the contact outcome"
    );
  });

  it("describes the other actions", () => {
    expect(describeActivity(row("customer.contacted_changed", { from: false, to: true })).summary).toBe("Marked as contacted");
    expect(describeActivity(row("customer.contacted_changed", { from: true, to: true })).summary).toBe(
      "Marked as contacted again"
    );
    expect(describeActivity(row("customer.note_edited", { to: "Hello" })).detail).toBe("Hello");
    expect(describeActivity(row("sequence.closed", { reason: "Asked not to call" }))).toEqual({
      summary: "Closed the no-answer sequence",
      detail: "Asked not to call",
    });
    expect(describeActivity(row("feedback.status_changed", { from: "new", to: "actioned" })).summary).toBe(
      "Marked feedback as Actioned (was New)"
    );
    expect(
      describeActivity(row("review.status_changed", { from: "new", to: "read", therapist: "Sam Example" })).summary
    ).toBe("Marked a review of Sam Example as Read (was New)");
    expect(describeActivity(row("review.client_viewed", { therapist: "Sam Example" })).summary).toBe(
      "Looked up who wrote a review of Sam Example"
    );
    expect(describeActivity(row("team.admin_added", { email: "a@fettle.ie" })).summary).toBe("Gave admin access to a@fettle.ie");
    expect(describeActivity(row("tasks.list_prepared", { created: 1 })).detail).toBe("1 new task");
    expect(describeActivity(row("something.new")).summary).toBe("something.new");
  });
});

describe("activityCustomer", () => {
  it("prefers the name, then the email or phone in the key", () => {
    expect(activityCustomer({ customer_name: "Jane Doe", customer_key: "email:jane@x.ie" })).toBe("Jane Doe");
    expect(activityCustomer({ customer_name: null, customer_key: "email:jane@x.ie" })).toBe("jane@x.ie");
    expect(activityCustomer({ customer_name: " ", customer_key: "phone:+353861234567" })).toBe("+353861234567");
    expect(activityCustomer({ customer_name: null, customer_key: null })).toBeNull();
  });
});

describe("activityBounds", () => {
  it("covers whole local days, including the last one", () => {
    const range = activityBounds({ from: "2026-11-01", to: "2026-11-03" });
    expect(new Date(range.from)).toEqual(new Date(2026, 10, 1));
    expect(new Date(range.to)).toEqual(new Date(2026, 10, 4));
    const today = activityBounds({ from: "2026-11-11", to: "2026-11-11" });
    expect(new Date(today.to)).toEqual(new Date(2026, 10, 12));
  });
});
