import { describe, expect, it } from "vitest";
import { type CustomerFollowup, blankFollowup } from "./customerFollowups";
import {
  applyOutcome,
  attemptInsert,
  contactFromKey,
  contactedSinceDue,
  countFollowUpsDue,
  describeReasons,
  followUpDueDate,
  followUpLater,
  followUpTiming,
  followUpTimingLabel,
  contactEmptyMessage,
  contactStatusOf,
  contactTabCounts,
  inContactTab,
  reasonCounts,
  validateReasons,
} from "./contactOutcomes";

function followup(customerKey: string, overrides: Partial<CustomerFollowup> = {}): CustomerFollowup {
  return { ...blankFollowup(customerKey), updated_at: "2026-10-07T09:00:00Z", ...overrides };
}

const NOW = new Date(2026, 9, 8, 11, 0); // 8 Oct 2026, local time

describe("not-continuing reasons", () => {
  it("needs at least one reason", () => {
    expect(validateReasons([], "")).toBe("Choose at least one reason.");
    expect(validateReasons(["price"], "")).toBeNull();
  });

  it("needs text when Other is ticked", () => {
    expect(validateReasons(["other"], "   ")).toBe("Enter the reason.");
    expect(validateReasons(["timing", "other"], "Moving abroad")).toBeNull();
  });

  it("limits the Other text", () => {
    expect(validateReasons(["other"], "x".repeat(501))).toMatch(/up to 500/);
  });

  it("describes reasons in plain words", () => {
    expect(describeReasons(["price", "other"], "Moving abroad")).toBe("Price, Other: Moving abroad");
    expect(describeReasons(["not_interested"], null)).toBe("No longer interested");
    expect(describeReasons(null, null)).toBe("");
  });
});

describe("attemptInsert", () => {
  it("keeps reasons in the popup's order without duplicates and trims the text", () => {
    expect(
      attemptInsert("email:a@x.ie", " Ann ", {
        outcome: "not_continuing",
        reasons: ["other", "price", "price"],
        reasonOther: "  moving  ",
      })
    ).toEqual({
      customer_key: "email:a@x.ie",
      customer_name: "Ann",
      outcome: "not_continuing",
      reasons: ["price", "other"],
      reason_other: "moving",
      method: null,
      note: null,
      source: null,
      customer_phone: null,
    });
  });

  it("saves the method, note, source and phone, trimmed", () => {
    expect(
      attemptInsert(
        "email:a@x.ie",
        "Ann",
        { outcome: "no_answer" },
        { method: "call", note: "  left a voicemail ", source: "hot_lead", customerPhone: " 087 123 " }
      )
    ).toMatchObject({ method: "call", note: "left a voicemail", source: "hot_lead", customer_phone: "087 123" });
    expect(
      attemptInsert("email:a@x.ie", "Ann", { outcome: "no_answer" }, { note: "   ", customerPhone: "" })
    ).toMatchObject({ note: null, customer_phone: null });
  });

  it("drops the Other text when Other isn't ticked", () => {
    expect(
      attemptInsert("email:a@x.ie", null, {
        outcome: "not_continuing",
        reasons: ["timing"],
        reasonOther: "leftover",
      }).reason_other
    ).toBeNull();
  });

  it("sends no reasons for other outcomes", () => {
    expect(attemptInsert("email:a@x.ie", "Ann", { outcome: "booked" })).toMatchObject({
      reasons: null,
      reason_other: null,
    });
  });
});

describe("applyOutcome (mirror of the database trigger)", () => {
  const apply = (rows: CustomerFollowup[], input: Parameters<typeof applyOutcome>[3]) =>
    applyOutcome(rows, "email:a@x.ie", "Ann", input, "alex@fettle.ie", NOW);

  it("counts No answer as an attempt, not as contacted", () => {
    const [row] = apply(apply([], { outcome: "no_answer" }), { outcome: "no_answer" });
    expect(row).toMatchObject({
      outcome: "no_answer",
      attempt_count: 2,
      contacted: false,
      last_reached_at: null,
      outcome_by_email: "alex@fettle.ie",
      customer_name: "Ann",
    });
  });

  it("sets a follow-up date 30 days out for Continue later, and marks contacted", () => {
    const [row] = apply([], { outcome: "follow_up_later" });
    expect(row.follow_up_due).toBe("2026-11-07");
    expect(row.contacted).toBe(true);
    expect(row.last_reached_at).toBe(NOW.toISOString());
  });

  it("clears the follow-up date and stores reasons when the outcome changes", () => {
    const later = apply([], { outcome: "follow_up_later" });
    const [row] = apply(later, { outcome: "not_continuing", reasons: ["price"] });
    expect(row).toMatchObject({
      outcome: "not_continuing",
      follow_up_due: null,
      not_continuing_reasons: ["price"],
      attempt_count: 2,
    });
  });

  it("Clear removes the outcome but keeps the attempt count and contacted status", () => {
    const booked = apply([], { outcome: "booked" });
    const [row] = apply(booked, { outcome: "cleared" });
    expect(row).toMatchObject({ outcome: null, outcome_at: null, attempt_count: 1, contacted: true });
  });

  it("only touches the given customer", () => {
    const other = followup("email:b@x.ie", { note: "keep" });
    const rows = apply([other], { outcome: "booked" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(other);
  });

  it("keeps an earlier manual contacted mark through No answer", () => {
    const [row] = apply([followup("email:a@x.ie", { contacted: true })], { outcome: "no_answer" });
    expect(row.contacted).toBe(true);
  });
});

describe("follow-up timing", () => {
  it("labels overdue, today, soon and later", () => {
    expect(followUpTiming("2026-10-05", NOW)).toEqual({ kind: "overdue", days: 3 });
    expect(followUpTiming("2026-10-08", NOW)).toEqual({ kind: "today", days: 0 });
    expect(followUpTiming("2026-10-09", NOW)).toEqual({ kind: "soon", days: 1 });
    expect(followUpTiming("2026-10-15", NOW)).toEqual({ kind: "soon", days: 7 });
    expect(followUpTiming("2026-10-16", NOW)).toEqual({ kind: "upcoming", days: 8 });
    expect(followUpTimingLabel({ kind: "overdue", days: 1 })).toBe("1 day overdue");
    expect(followUpTimingLabel({ kind: "soon", days: 1 })).toBe("Due tomorrow");
    expect(followUpTimingLabel({ kind: "upcoming", days: 12 })).toBe("Due in 12 days");
  });

  it("works out the due date from the day it was recorded", () => {
    expect(followUpDueDate(new Date(2026, 0, 31, 23, 30))).toBe("2026-03-02");
  });

  it("lists and counts only Continue later customers that are due", () => {
    const rows = [
      followup("email:a@x.ie", { outcome: "follow_up_later", follow_up_due: "2026-10-20" }),
      followup("email:b@x.ie", { outcome: "follow_up_later", follow_up_due: "2026-10-01" }),
      followup("email:c@x.ie", { outcome: "follow_up_later", follow_up_due: "2026-10-08" }),
      followup("email:d@x.ie", { outcome: "booked" }),
    ];
    expect(followUpLater(rows).map((r) => r.customer_key)).toEqual([
      "email:b@x.ie",
      "email:c@x.ie",
      "email:a@x.ie",
    ]);
    expect(countFollowUpsDue(rows, NOW)).toBe(2);
  });

  it("doesn't count one contacted since it fell due", () => {
    const due = { outcome: "follow_up_later", follow_up_due: "2026-10-05", contacted: true };
    const rows = [
      // Contacted when they said "later", not since.
      followup("email:a@x.ie", { ...due, contacted_at: "2026-09-05T10:00:00Z" }),
      followup("email:b@x.ie", { ...due, contacted_at: "2026-10-05T10:00:00Z" }),
    ];
    expect(rows.map(contactedSinceDue)).toEqual([false, true]);
    expect(countFollowUpsDue(rows, NOW)).toBe(1);
  });
});

describe("outcome filter and report helpers", () => {
  it("counts reasons across not-continuing customers only", () => {
    const rows = [
      followup("email:a@x.ie", { outcome: "not_continuing", not_continuing_reasons: ["price", "timing"] }),
      followup("email:b@x.ie", { outcome: "not_continuing", not_continuing_reasons: ["price"] }),
      followup("email:c@x.ie", { outcome: "booked", not_continuing_reasons: ["price"] }),
    ];
    expect(reasonCounts(rows)).toEqual({ price: 2, timing: 1, not_interested: 0, other: 0 });
  });

  it("reads email or phone from the customer key", () => {
    expect(contactFromKey("email:a@x.ie")).toEqual({ email: "a@x.ie", phone: null });
    expect(contactFromKey("phone:0871234567")).toEqual({ email: null, phone: "0871234567" });
    expect(contactFromKey("appointment:123")).toEqual({ email: null, phone: null });
  });
});

describe("contact tabs", () => {
  it("puts each customer under their outcome, else contacted or not contacted", () => {
    expect(contactStatusOf(undefined)).toBe("not_contacted");
    expect(contactStatusOf(followup("email:a@x.ie"))).toBe("not_contacted");
    expect(contactStatusOf(followup("email:a@x.ie", { contacted: true }))).toBe("contacted");
    expect(contactStatusOf(followup("email:a@x.ie", { contacted: true, outcome: "booked" }))).toBe("booked");
    expect(contactStatusOf(followup("email:a@x.ie", { outcome: "no_answer" }))).toBe("no_answer");
    // An outcome this version doesn't know counts as no outcome.
    expect(contactStatusOf(followup("email:a@x.ie", { outcome: "something_new" }))).toBe("not_contacted");
  });

  it("matches the chosen tab, and All matches everyone", () => {
    const later = followup("email:a@x.ie", { outcome: "follow_up_later" });
    expect(inContactTab(later, "follow_up_later")).toBe(true);
    expect(inContactTab(later, "not_contacted")).toBe(false);
    expect(inContactTab(later, "all")).toBe(true);
    expect(inContactTab(undefined, "not_contacted")).toBe(true);
  });

  it("counts every tab, All being everyone listed", () => {
    const byKey = new Map(
      [
        followup("email:b@x.ie", { outcome: "no_answer" }),
        followup("email:c@x.ie", { outcome: "no_answer" }),
        followup("email:d@x.ie", { contacted: true }),
        followup("email:e@x.ie", { outcome: "not_continuing" }),
      ].map((f) => [f.customer_key, f])
    );
    const keys = ["email:a@x.ie", "email:b@x.ie", "email:c@x.ie", "email:d@x.ie", "email:e@x.ie"];
    expect(contactTabCounts(keys, byKey)).toEqual({
      not_contacted: 1,
      no_answer: 2,
      follow_up_later: 0,
      not_continuing: 1,
      booked: 0,
      contacted: 1,
      all: 5,
    });
  });

  it("says why a tab is empty", () => {
    expect(contactEmptyMessage("not_contacted")).toMatch(/Everyone here has been contacted/);
    expect(contactEmptyMessage("booked")).toBe('No one here is marked "Booked".');
  });
});
