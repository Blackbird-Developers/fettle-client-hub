import { describe, expect, it } from "vitest";
import { type SessionRow, buildHistories } from "../admin-analytics/logic.ts";
import { checkinArm } from "../checkin-emails/logic.ts";
import {
  DAY_MS,
  type FirstSessionCandidate,
  type SkipContext,
  addDaysToKey,
  allTimesLink,
  FIRST_SESSION_CAMPAIGN,
  daysToLookUp,
  dublinParts,
  firstSessionArm,
  firstSessionCandidates,
  labelSkip,
  liveSkip,
  maxPerRun,
  monthsToLookUp,
  offeredTimes,
  parseAcuityTime,
  sessionEnd,
  skipReason,
  slotLink,
  withinSendingHours,
} from "./logic.ts";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
// Thursday 17 December 2026, 14:00 in Dublin (UTC+0 in winter).
const NOW = Date.parse("2026-12-17T14:00:00Z");

let nextId = 1;
function session(customerKey: string, at: number, extra: Partial<SessionRow> = {}): SessionRow {
  return {
    id: nextId++,
    customerKey,
    at,
    createdAt: at - 3 * DAY_MS,
    kind: "therapy",
    bookedByClient: true,
    calendarId: 111,
    canceled: false,
    category: "individual",
    bookingSource: "hub",
    ...extra,
  };
}

const candidatesFor = (rows: SessionRow[], now = NOW) => firstSessionCandidates(buildHistories(rows), now);
/** A session that ended this many minutes before NOW. */
const endedAgo = (minutes: number, service: "individual" | "couples" | "youth" = "individual") =>
  NOW - minutes * MINUTE - (service === "individual" ? 50 : 60) * MINUTE;

describe("firstSessionCandidates", () => {
  it("picks clients whose first paid therapy session ended 10 minutes to 16 hours ago with nothing since", () => {
    const rows = [
      session("email:a@example.com", endedAgo(30)),
      session("email:b@example.com", endedAgo(15 * 60, "couples"), { category: "couples", calendarId: 222 }),
      session("email:c@example.com", endedAgo(10)),
      // A free care call before the first session doesn't stop it being the first.
      session("email:d@example.com", NOW - 5 * DAY_MS, { kind: "intro", category: null }),
      session("email:d@example.com", endedAgo(45)),
    ];
    const { candidates, counts } = candidatesFor(rows);
    expect(counts).toEqual({ ended: 4, booked: 0, unverified: 0 });
    // Earliest session first.
    expect(candidates.map((c) => [c.customerKey, c.service, c.minutesSinceEnd])).toEqual([
      ["email:b@example.com", "couples", 900],
      ["email:d@example.com", "individual", 45],
      ["email:a@example.com", "individual", 30],
      ["email:c@example.com", "individual", 10],
    ]);
    expect(candidates[0].calendarId).toBe(222);
  });

  it("leaves out sessions still going, just finished, or ended more than 16 hours ago", () => {
    const rows = [
      session("email:a@example.com", NOW - 30 * MINUTE),
      session("email:b@example.com", endedAgo(9)),
      session("email:c@example.com", endedAgo(16 * 60 + 1)),
      session("email:d@example.com", NOW + DAY_MS),
    ];
    expect(candidatesFor(rows)).toEqual({ candidates: [], counts: { ended: 0, booked: 0, unverified: 0 } });
  });

  it("only follows a client's first paid therapy session", () => {
    const rows = [
      session("email:a@example.com", NOW - 40 * DAY_MS),
      session("email:a@example.com", endedAgo(30)),
      // An assessment isn't a therapy session, so the session after it is still the first.
      session("email:b@example.com", NOW - 10 * DAY_MS, { kind: "assessment", category: "assessment" }),
      session("email:b@example.com", endedAgo(30)),
      // A cancelled earlier session never counts.
      session("email:c@example.com", NOW - 10 * DAY_MS, { canceled: true }),
      session("email:c@example.com", endedAgo(30)),
    ];
    expect(candidatesFor(rows).candidates.map((c) => c.customerKey)).toEqual([
      "email:b@example.com",
      "email:c@example.com",
    ]);
  });

  it("counts clients with something booked since, and those without an email", () => {
    const rows = [
      session("email:a@example.com", endedAgo(30)),
      session("email:a@example.com", NOW + 7 * DAY_MS),
      session("email:b@example.com", endedAgo(30)),
      session("email:b@example.com", NOW + 2 * DAY_MS, { kind: "intro", category: null }),
      session("phone:353870000000", endedAgo(30)),
    ];
    const { candidates, counts } = candidatesFor(rows);
    expect(candidates).toEqual([]);
    expect(counts).toEqual({ ended: 3, booked: 2, unverified: 1 });
  });

  it("uses each service's length to work out when it ended", () => {
    expect(sessionEnd(0, "individual")).toBe(50 * MINUTE);
    expect(sessionEnd(0, "couples")).toBe(60 * MINUTE);
    expect(sessionEnd(0, "youth")).toBe(60 * MINUTE);
  });
});

describe("withinSendingHours", () => {
  it("sends from 08:00 to 21:00 Irish time, in winter and summer", () => {
    expect(withinSendingHours(Date.parse("2026-12-17T07:59:00Z"))).toBe(false);
    expect(withinSendingHours(Date.parse("2026-12-17T08:00:00Z"))).toBe(true);
    expect(withinSendingHours(Date.parse("2026-12-17T20:59:00Z"))).toBe(true);
    expect(withinSendingHours(Date.parse("2026-12-17T21:00:00Z"))).toBe(false);
    // Irish summer time is UTC+1.
    expect(withinSendingHours(Date.parse("2026-07-01T07:00:00Z"))).toBe(true);
    expect(withinSendingHours(Date.parse("2026-07-01T06:59:00Z"))).toBe(false);
    expect(withinSendingHours(Date.parse("2026-07-01T20:00:00Z"))).toBe(false);
  });
});

const candidate: FirstSessionCandidate = {
  customerKey: "email:a@example.com",
  sessionId: 500,
  sessionAt: NOW - 2 * HOUR,
  service: "individual",
  calendarId: 111,
  minutesSinceEnd: 70,
};

function ctx(patch: Partial<SkipContext> = {}): SkipContext {
  return {
    doneSessions: new Set(),
    labels: new Map(),
    plannedEndingLabels: new Set(),
    emails: new Map([[500, "a@example.com"]]),
    suppressed: new Set(),
    outcomes: new Map(),
    ...patch,
  };
}

describe("skipReason", () => {
  it("lets a client through when nothing stops them", () => {
    expect(skipReason(candidate, ctx())).toBeNull();
  });

  it("gives the first reason that applies", () => {
    expect(skipReason(candidate, ctx({ doneSessions: new Set([500]) }))).toBe("already_done");
    expect(skipReason(candidate, ctx({ labels: new Map([[500, ["No Show"]]]) }))).toBe("no_show");
    expect(
      skipReason(candidate, ctx({ labels: new Map([[500, ["Finished"]]]), plannedEndingLabels: new Set(["finished"]) })),
    ).toBe("planned_ending");
    expect(skipReason(candidate, ctx({ emails: new Map([[500, null]]) }))).toBe("no_email");
    expect(skipReason(candidate, ctx({ suppressed: new Set(["a@example.com"]) }))).toBe("suppressed");
    expect(
      skipReason(
        candidate,
        ctx({ outcomes: new Map([["email:a@example.com", [{ outcome: "booked", at: NOW - HOUR }]]]) }),
      ),
    ).toBe("staff_outcome");
  });

  it("ignores staff outcomes from before the session", () => {
    const outcomes = new Map([["email:a@example.com", [{ outcome: "not_continuing", at: NOW - 30 * DAY_MS }]]]);
    expect(skipReason(candidate, ctx({ outcomes }))).toBeNull();
  });
});

describe("labelSkip", () => {
  it("spots no-show labels however they're written, before planned endings", () => {
    expect(labelSkip(["no-show"], new Set())).toBe("no_show");
    expect(labelSkip([" No Show "], new Set(["no show"]))).toBe("no_show");
    expect(labelSkip(["Planned ending"], new Set(["planned ending"]))).toBe("planned_ending");
    expect(labelSkip(["Paid"], new Set())).toBeNull();
  });
});

describe("liveSkip", () => {
  const at = new Date(candidate.sessionAt).toISOString().replace(/\.\d{3}Z$/, "+0000");
  const live = (patch: Partial<{ id: number; datetime: string; canceled: boolean; labels: string[] }> = {}) => ({
    id: 500,
    datetime: at,
    canceled: false,
    labels: [],
    ...patch,
  });

  it("passes when the session stands and nothing is booked since", () => {
    expect(liveSkip(candidate, [live()], new Set())).toBeNull();
  });

  it("stops when the client has booked since", () => {
    const next = live({ id: 501, datetime: "2026-12-24T12:00:00+0000" });
    expect(liveSkip(candidate, [live(), next], new Set())).toBe("booked_in_acuity");
  });

  it("stops when the session was cancelled or moved since the copy was made", () => {
    expect(liveSkip(candidate, [live({ canceled: true })], new Set())).toBe("session_changed");
    expect(liveSkip(candidate, [], new Set())).toBe("session_changed");
    // Moved to the next day: no longer a session that just ended.
    expect(liveSkip(candidate, [live({ datetime: "2026-12-18T12:00:00+0000" })], new Set())).toBe("session_changed");
    // Moved an hour earlier.
    const earlier = new Date(candidate.sessionAt - HOUR).toISOString().replace(/\.\d{3}Z$/, "+0000");
    expect(liveSkip(candidate, [live({ datetime: earlier })], new Set())).toBe("session_changed");
  });

  it("stops on a no-show or planned-ending label added since the copy was made", () => {
    expect(liveSkip(candidate, [live({ labels: ["No Show"] })], new Set())).toBe("no_show");
    expect(liveSkip(candidate, [live({ labels: ["Finished"] })], new Set(["finished"]))).toBe("planned_ending");
  });
});

describe("hold-out", () => {
  it("is the same group as the day-7 check-in", async () => {
    for (const key of ["email:a@example.com", "email:b@example.com", "email:c@example.com", "email:d@example.com"]) {
      expect(await firstSessionArm(key)).toBe(await checkinArm(key));
    }
  });
});

describe("maxPerRun", () => {
  it("reads the cap, or falls back to 25", () => {
    expect(maxPerRun("10")).toBe(10);
    expect(maxPerRun(undefined)).toBe(25);
    expect(maxPerRun("lots")).toBe(25);
    expect(maxPerRun("0")).toBe(25);
  });
});

describe("Irish dates", () => {
  it("reads Acuity's times, whose offset has no colon", () => {
    expect(parseAcuityTime("2026-07-01T18:00:00+0100")).toBe(Date.parse("2026-07-01T17:00:00Z"));
    expect(Number.isNaN(parseAcuityTime("soon"))).toBe(true);
  });

  it("gives the Irish date and clock time, and adds days across months", () => {
    expect(dublinParts(Date.parse("2026-07-01T23:30:00Z"))).toEqual({ date: "2026-07-02", clock: "00:30" });
    expect(dublinParts(Date.parse("2026-12-17T18:00:00Z"))).toEqual({ date: "2026-12-17", clock: "18:00" });
    expect(addDaysToKey("2026-12-28", 7)).toBe("2027-01-04");
  });

  it("looks up one month, or two when the 14 days cross into the next", () => {
    expect(monthsToLookUp(Date.parse("2026-12-01T10:00:00Z"))).toEqual(["2026-12"]);
    expect(monthsToLookUp(NOW)).toEqual(["2026-12"]);
    expect(monthsToLookUp(Date.parse("2026-12-20T10:00:00Z"))).toEqual(["2026-12", "2027-01"]);
  });
});

describe("daysToLookUp", () => {
  const sessionAt = Date.parse("2026-12-17T12:00:00Z");

  it("takes the first 5 open days from tomorrow and adds the day a week after the session", () => {
    const open = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2027-01-05"];
    expect(daysToLookUp(open, sessionAt, NOW)).toEqual([
      "2026-12-18",
      "2026-12-19",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
    ]);
  });

  it("doesn't add the week-later day when it isn't open", () => {
    expect(daysToLookUp(["2026-12-18", "2026-12-18"], sessionAt, NOW)).toEqual(["2026-12-18"]);
  });
});

describe("offeredTimes", () => {
  // First session Thursday 17 December at 12:00; NOW is 14:00 the same day.
  const sessionAt = Date.parse("2026-12-17T12:00:00Z");

  it("puts the same time next week first, then the first and last time of each day", () => {
    const slots = [
      "2026-12-17T18:00:00+0000", // too soon (under 12 hours)
      "2026-12-18T09:00:00+0000",
      "2026-12-18T11:00:00+0000",
      "2026-12-18T19:00:00+0000",
      "2026-12-21T10:00:00+0000",
      "2026-12-24T12:00:00+0000", // same time next week
      "2026-12-24T15:00:00+0000",
      "2027-01-05T10:00:00+0000", // more than 14 days ahead
    ];
    expect(offeredTimes(sessionAt, slots, NOW)).toEqual({
      sameTimeNextWeek: "2026-12-24T12:00:00+0000",
      others: [
        "2026-12-18T09:00:00+0000",
        "2026-12-18T19:00:00+0000",
        "2026-12-21T10:00:00+0000",
        "2026-12-24T15:00:00+0000",
      ],
    });
  });

  it("offers at most 6 times, soonest days first", () => {
    const slots = ["18", "19", "21", "22", "23"].flatMap((d) => [
      `2026-12-${d}T09:00:00+0000`,
      `2026-12-${d}T13:00:00+0000`,
      `2026-12-${d}T18:00:00+0000`,
    ]);
    const { sameTimeNextWeek, others } = offeredTimes(sessionAt, slots, NOW);
    expect(sameTimeNextWeek).toBeNull();
    expect(others).toEqual([
      "2026-12-18T09:00:00+0000",
      "2026-12-18T18:00:00+0000",
      "2026-12-19T09:00:00+0000",
      "2026-12-19T18:00:00+0000",
      "2026-12-21T09:00:00+0000",
      "2026-12-21T18:00:00+0000",
    ]);
  });

  it("keeps the same clock time across the change to summer time", () => {
    // Session Thursday 26 March 2026 at 18:00 Irish time (UTC+0); a week on is
    // Thursday 2 April at 18:00 Irish summer time, 17:00 UTC.
    const march = Date.parse("2026-03-26T18:00:00Z");
    const now = Date.parse("2026-03-26T19:30:00Z");
    const { sameTimeNextWeek } = offeredTimes(march, ["2026-04-02T18:00:00+0100", "2026-04-02T19:00:00+0100"], now);
    expect(sameTimeNextWeek).toBe("2026-04-02T18:00:00+0100");
  });

  it("drops unreadable and repeated times, and returns nothing when nothing is free", () => {
    expect(offeredTimes(sessionAt, ["soon", "2026-12-18T09:00:00+0000", "2026-12-18T09:00:00+0000"], NOW)).toEqual({
      sameTimeNextWeek: null,
      others: ["2026-12-18T09:00:00+0000"],
    });
    expect(offeredTimes(sessionAt, [], NOW)).toEqual({ sameTimeNextWeek: null, others: [] });
  });
});

describe("links", () => {
  it("opens the booking page on the time step with the time chosen", () => {
    const url = new URL(slotLink(111, "couples", "2026-12-24T12:00:00+0000"));
    expect(url.origin + url.pathname).toBe("https://my.fettle.ie/book");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      therapist: "111",
      service: "couples",
      slot: "2026-12-24T12:00:00+0000",
      step: "slot",
      utm_source: "email",
      utm_medium: "email",
      utm_campaign: "first_session",
      utm_content: "time",
    });
    expect(allTimesLink(111, "individual")).toBe(
      "https://my.fettle.ie/book?therapist=111&service=individual&utm_source=email&utm_medium=email&utm_campaign=first_session&utm_content=all_times",
    );
  });

  it("tags every link with the campaign the Email page counts bookings by", () => {
    for (const link of [slotLink(111, "youth", "2026-12-24T12:00:00+0000"), allTimesLink(111, "youth")]) {
      expect(new URL(link).searchParams.get("utm_campaign")).toBe(FIRST_SESSION_CAMPAIGN);
    }
  });
});
