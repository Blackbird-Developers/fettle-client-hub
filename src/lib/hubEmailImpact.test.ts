import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_EMAILS } from "./hubEmails";
import {
  type HubEmailImpact,
  NOT_MEASURED,
  impactByType,
  impactGoal,
  impactLines,
  impactRate,
  isMeasured,
  toImpact,
} from "./hubEmailImpact";

const people = (extra: Partial<HubEmailImpact> = {}): HubEmailImpact => ({
  unit: "people",
  windowDays: 3,
  counted: 70,
  done: 41,
  waiting: 7,
  unmatched: 0,
  dataAsOf: "2026-12-13T21:47:00Z",
  ...extra,
});

describe("toImpact", () => {
  it("turns database counts, which can be strings, into numbers", () => {
    expect(
      toImpact({
        email_type: "booking_confirmed_card",
        unit: "bookings",
        window_days: null,
        counted: "212",
        done: "190",
        waiting: 12,
        unmatched: "3",
        data_as_of: "2026-12-13T21:47:00Z",
      })
    ).toEqual({
      unit: "bookings",
      windowDays: null,
      counted: 212,
      done: 190,
      waiting: 12,
      unmatched: 3,
      dataAsOf: "2026-12-13T21:47:00Z",
    });
  });

  it("keys the rows by email type", () => {
    const map = impactByType([
      { email_type: "bundle_low", unit: "people", window_days: 30, counted: 4, done: 1, waiting: 0, unmatched: 0, data_as_of: null },
    ]);
    expect(map.get("bundle_low")?.windowDays).toBe(30);
  });
});

describe("impactGoal and impactLines", () => {
  it("uses the window the database counted with", () => {
    expect(impactGoal("payment_reminder", people())).toBe("paid for a session within 3 days");
    expect(impactGoal("payment_reminder", people({ windowDays: 1 }))).toBe("paid for a session within a day");
    expect(impactGoal("bundle_low")).toBe("bought a bundle within 30 days");
    expect(impactGoal("password_reset")).toBe("signed in afterwards");
    expect(impactGoal("chat_alert")).toBeNull();
  });

  it("says how many people did it and how many are still inside their time", () => {
    expect(impactRate(people())).toBe("59%");
    expect(impactLines("payment_reminder", people())).toEqual([
      "41 of 70 people paid for a session within 3 days.",
      "7 more people are still inside the 3 days.",
    ]);
    expect(impactLines("password_reset", people({ windowDays: 1, counted: 1, done: 1, waiting: 1 }))).toEqual([
      "1 of 1 person signed in afterwards.",
      "1 more person is still inside the day.",
    ]);
  });

  it("counts booking emails by booking", () => {
    const bookings = people({ unit: "bookings", windowDays: null, counted: 212, done: 190, waiting: 12, unmatched: 1 });
    expect(impactLines("booking_confirmed_bundle", bookings)).toEqual([
      "190 of 212 booked sessions went ahead.",
      "12 sessions are still to come.",
      "1 booking couldn't be found in Acuity's copy yet.",
    ]);
    expect(impactLines("session_moved", { ...bookings, counted: 1, done: 1, waiting: 0, unmatched: 0 })).toEqual([
      "1 of 1 moved session went ahead.",
    ]);
  });

  it("has nothing to divide by until someone's time is up", () => {
    const fresh = people({ counted: 0, done: 0, waiting: 3 });
    expect(impactRate(fresh)).toBe("n/a");
    expect(impactLines("payment_reminder", fresh)).toEqual(["3 more people are still inside the 3 days."]);
    expect(impactLines("payment_reminder", people({ counted: 0, done: 0, waiting: 0 }))).toEqual(["No one to count yet."]);
  });
});

describe("impact covers the catalogue", () => {
  const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261214160000_hub_email_impact.sql"), "utf8");

  it("says what impact means, or why there's none, for every email the hub sends", () => {
    for (const email of HUB_EMAILS) {
      if (email.status !== "live" && email.status !== "off") continue;
      expect(isMeasured(email.id) || email.id in NOT_MEASURED, email.id).toBe(true);
    }
  });

  it("describes every type the database measures, and the database measures every type described", () => {
    for (const email of HUB_EMAILS) {
      if (!isMeasured(email.id)) continue;
      expect(sql.includes(`'${email.id}'`) || email.id.startsWith("portal_invite_"), email.id).toBe(true);
    }
    const quoted = new Set([...sql.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    for (const email of HUB_EMAILS) {
      if (quoted.has(email.id)) expect(isMeasured(email.id), email.id).toBe(true);
    }
  });

  it("uses the same windows as the database", () => {
    const windows = Object.fromEntries(
      [...sql.matchAll(/\('([a-z_]+)', (\d+)\)/g)].map((m) => [m[1], Number(m[2])])
    );
    expect(windows).toEqual({
      payment_reminder: 3,
      bundle_low: 30,
      bundle_used_up: 30,
      password_reset: 1,
      therapist_setup: 7,
      chat_reply: 7,
    });
    for (const [type, days] of Object.entries(windows)) {
      if (days === 1) continue;
      const goal = impactGoal(type) ?? "";
      if (goal.includes("within")) expect(goal, type).toContain(`within ${days} days`);
    }
  });
});
