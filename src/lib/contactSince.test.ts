import { describe, expect, it } from "vitest";
import { followupSince, followupsSince, wasContactedBefore } from "./contactSince";
import { type CustomerFollowup, blankFollowup } from "./customerFollowups";

const KEY = "email:a@example.com";
const SESSION = Date.parse("2026-12-10T10:00:00Z");
const BEFORE = "2026-12-01T09:00:00Z";
const AFTER = "2026-12-11T09:00:00Z";
const followup = (overrides: Partial<CustomerFollowup>): CustomerFollowup => ({ ...blankFollowup(KEY), ...overrides });

describe("followupSince", () => {
  it("leaves off contact from before, and keeps the note and attempts", () => {
    const old = followup({
      contacted: true,
      contacted_at: BEFORE,
      contacted_by_email: "staff@example.com",
      outcome: "follow_up_later",
      outcome_at: BEFORE,
      follow_up_due: "2026-12-31",
      note: "Prefers mornings",
      attempt_count: 2,
    });
    expect(followupSince(old, SESSION)).toMatchObject({
      contacted: false,
      contacted_at: null,
      contacted_by_email: null,
      outcome: null,
      follow_up_due: null,
      note: "Prefers mornings",
      attempt_count: 2,
    });
  });

  it("returns the same record when all of it counts, or there's nothing to compare with", () => {
    const recent = followup({ contacted: true, contacted_at: AFTER });
    expect(followupSince(recent, SESSION)).toBe(recent);
    const old = followup({ contacted: true, contacted_at: BEFORE });
    expect(followupSince(old, null)).toBe(old);
    expect(followupSince(undefined, SESSION)).toBeUndefined();
  });

  it("takes contact and outcome separately", () => {
    const marked = followup({ contacted: true, contacted_at: AFTER, outcome: "no_answer", outcome_at: BEFORE });
    expect(followupSince(marked, SESSION)).toMatchObject({ contacted: true, outcome: null });
    // Booked means they were reached; No answer doesn't.
    const reached = followup({ contacted: true, contacted_at: BEFORE, outcome: "booked", outcome_at: AFTER });
    expect(followupSince(reached, SESSION)).toBe(reached);
    const missed = followup({ contacted: true, contacted_at: BEFORE, outcome: "no_answer", outcome_at: AFTER });
    expect(followupSince(missed, SESSION)).toMatchObject({ contacted: false, outcome: "no_answer" });
  });

  it("counts plain contact for a planned call only from when it's due", () => {
    const due = Date.parse("2026-12-31T00:00:00Z");
    expect(followupSince(followup({ contacted: true, contacted_at: AFTER }), SESSION, due)?.contacted).toBe(false);
    expect(followupSince(followup({ contacted: true, contacted_at: "2026-12-31T09:00:00Z" }), SESSION, due)?.contacted).toBe(true);
    const booked = followup({ contacted: true, contacted_at: AFTER, outcome: "booked", outcome_at: AFTER });
    expect(followupSince(booked, SESSION, due)).toBe(booked);
  });
});

describe("followupsSince", () => {
  const saved = new Map([[KEY, followup({ contacted: true, contacted_at: "2026-12-05T09:00:00Z" })]]);
  const list = (...dates: (string | null)[]) =>
    followupsSince(dates.map((at) => ({ at })), () => KEY, (row) => row, saved).get(KEY);

  it("goes by each row's own date, and the latest when a client is listed twice", () => {
    expect(list("2026-12-01T10:00:00Z")?.contacted).toBe(true);
    expect(list("2026-12-10T10:00:00Z")?.contacted).toBe(false);
    expect(list("2026-12-01T10:00:00Z", "2026-12-10T10:00:00Z")?.contacted).toBe(false);
    expect(list(null)?.contacted).toBe(true);
  });

  it("has no entry for a client with nothing recorded", () => {
    expect(followupsSince([{ at: BEFORE }], () => "email:b@example.com", (row) => row, saved).size).toBe(0);
  });
});

describe("wasContactedBefore", () => {
  it("is true only when the saved mark isn't shown here", () => {
    const old = followup({ contacted: true, contacted_at: BEFORE });
    expect(wasContactedBefore(old, followupSince(old, SESSION))).toBe(true);
    expect(wasContactedBefore(old, old)).toBe(false);
    expect(wasContactedBefore(followup({}), followup({}))).toBe(false);
    expect(wasContactedBefore(undefined, undefined)).toBe(false);
  });
});
