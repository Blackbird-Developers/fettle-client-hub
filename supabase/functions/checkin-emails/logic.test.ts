import { describe, expect, it } from "vitest";
import { type SessionRow, buildHistories } from "../admin-analytics/logic.ts";
import type { TherapistRow } from "../_shared/therapists.ts";
import {
  DAY_MS,
  type CheckinCandidate,
  type SkipContext,
  bookableKeys,
  bookingTarget,
  checkinArm,
  checkinCandidates,
  checkinLinks,
  isCheckinToken,
  labelNames,
  liveCheck,
  maxPerRun,
  newCheckinToken,
  parseLabelList,
  skipReason,
} from "./logic.ts";

const NOW = Date.parse("2026-12-17T10:00:00Z");
const daysAgo = (days: number, hours = 0) => NOW - days * DAY_MS - hours * 60 * 60 * 1000;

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

const candidatesFor = (rows: SessionRow[]) => checkinCandidates(buildHistories(rows), NOW);

describe("checkinCandidates", () => {
  it("picks a client whose latest paid therapy session was 7, 8 or 9 days ago with nothing since", () => {
    const rows = [
      session("email:a@example.com", daysAgo(20)),
      session("email:a@example.com", daysAgo(7, 1)),
      session("email:b@example.com", daysAgo(8, 1), { category: "couples", calendarId: 222 }),
      session("email:c@example.com", daysAgo(9, 23)),
    ];
    const { candidates, counts } = candidatesFor(rows);
    expect(counts).toEqual({ inWindow: 3, booked: 0, unverified: 0 });
    // Oldest session first.
    expect(candidates.map((c) => [c.customerKey, c.days, c.sessionNumber, c.service])).toEqual([
      ["email:c@example.com", 9, 1, "individual"],
      ["email:b@example.com", 8, 1, "couples"],
      ["email:a@example.com", 7, 2, "individual"],
    ]);
    expect(candidates[1].calendarId).toBe(222);
  });

  it("leaves out day 6 and day 10 onwards", () => {
    const rows = [
      session("email:early@example.com", daysAgo(6, 23)),
      session("email:late@example.com", daysAgo(10, 0)),
    ];
    expect(candidatesFor(rows)).toEqual({ candidates: [], counts: { inWindow: 0, booked: 0, unverified: 0 } });
  });

  it("leaves out anyone with something after the session: a future session, a free care call, any kind", () => {
    const rows = [
      session("email:future@example.com", daysAgo(7, 2)),
      session("email:future@example.com", NOW + 3 * DAY_MS),
      session("email:call@example.com", daysAgo(8)),
      session("email:call@example.com", NOW + DAY_MS, { kind: "intro", category: null }),
      session("email:held@example.com", daysAgo(9)),
      session("email:held@example.com", daysAgo(2), { kind: "assessment", category: "assessment" }),
    ];
    const { candidates, counts } = candidatesFor(rows);
    expect(candidates).toEqual([]);
    // All three are in the window; each has something after the session
    // (the assessment isn't paid therapy, but it was held after it).
    expect(counts).toEqual({ inWindow: 3, booked: 3, unverified: 0 });
  });

  it("ignores cancelled sessions on both sides", () => {
    const rows = [
      session("email:x@example.com", daysAgo(8)),
      session("email:x@example.com", NOW + DAY_MS, { canceled: true }),
      session("email:x@example.com", daysAgo(3), { canceled: true }),
    ];
    expect(candidatesFor(rows).candidates.map((c) => c.customerKey)).toEqual(["email:x@example.com"]);
  });

  it("counts clients without an email but leaves them out", () => {
    const rows = [session("phone:353870000000", daysAgo(7, 3))];
    expect(candidatesFor(rows)).toEqual({ candidates: [], counts: { inWindow: 1, booked: 0, unverified: 1 } });
  });

  it("uses only paid therapy sessions as the session to follow", () => {
    const rows = [
      session("email:intro@example.com", daysAgo(8), { kind: "intro", category: null }),
      session("email:assess@example.com", daysAgo(8), { kind: "assessment", category: "assessment" }),
    ];
    expect(candidatesFor(rows).candidates).toEqual([]);
  });
});

const candidate: CheckinCandidate = {
  customerKey: "email:jamie@example.com",
  sessionId: 9001,
  sessionAt: daysAgo(7),
  service: "individual",
  calendarId: 111,
  sessionNumber: 1,
  days: 7,
};

function ctx(patch: Partial<SkipContext> = {}): SkipContext {
  return {
    doneSessions: new Set(),
    recentClients: new Set(),
    labels: new Map([[9001, []]]),
    plannedEndingLabels: new Set(),
    emails: new Map([[9001, "jamie@example.com"]]),
    suppressed: new Set(),
    outcomes: new Map(),
    ...patch,
  };
}

describe("skipReason", () => {
  it("lets a client through when nothing applies", () => {
    expect(skipReason(candidate, ctx())).toBeNull();
  });

  it("skips a session already handled and a client checked in within 30 days", () => {
    expect(skipReason(candidate, ctx({ doneSessions: new Set([9001]) }))).toBe("already_done");
    expect(skipReason(candidate, ctx({ recentClients: new Set(["email:jamie@example.com"]) }))).toBe("recent_checkin");
  });

  it("skips a planned ending only when its label is one Fettle chose, ignoring case and spaces", () => {
    const labelled = ctx({ labels: new Map([[9001, [" Finished "]]]) });
    expect(skipReason(candidate, labelled)).toBeNull();
    expect(skipReason(candidate, { ...labelled, plannedEndingLabels: parseLabelList("finished, planned ending") })).toBe(
      "planned_ending",
    );
  });

  it("skips no address and unsubscribed or bounced addresses", () => {
    expect(skipReason(candidate, ctx({ emails: new Map([[9001, null]]) }))).toBe("no_email");
    expect(skipReason(candidate, ctx({ suppressed: new Set(["jamie@example.com"]) }))).toBe("suppressed");
  });

  it("skips clients staff have marked booked, not continuing or to call later since the session", () => {
    for (const outcome of ["booked", "not_continuing", "follow_up_later"]) {
      const outcomes = new Map([["email:jamie@example.com", [{ outcome, at: candidate.sessionAt + DAY_MS }]]]);
      expect(skipReason(candidate, ctx({ outcomes })), outcome).toBe("staff_outcome");
    }
    // No answer, or an outcome from before the session, doesn't count.
    const outcomes = new Map([
      [
        "email:jamie@example.com",
        [
          { outcome: "no_answer", at: candidate.sessionAt + DAY_MS },
          { outcome: "not_continuing", at: candidate.sessionAt - DAY_MS },
        ],
      ],
    ]);
    expect(skipReason(candidate, ctx({ outcomes }))).toBeNull();
  });
});

describe("liveCheck", () => {
  const at = new Date(candidate.sessionAt).toISOString();
  it("is clear when Acuity shows the session and nothing after it", () => {
    expect(liveCheck(candidate, [{ id: 9001, datetime: at }, { id: 1, datetime: "2026-11-01T10:00:00Z" }])).toBeNull();
  });

  it("finds a booking made since the copy was refreshed", () => {
    expect(liveCheck(candidate, [{ id: 9001, datetime: at }, { id: 9002, datetime: "2026-12-20T10:00:00Z" }])).toBe(
      "booked_in_acuity",
    );
  });

  it("ignores cancelled bookings, and notices when the session itself is gone", () => {
    expect(
      liveCheck(candidate, [{ id: 9001, datetime: at }, { id: 9002, datetime: "2026-12-20T10:00:00Z", canceled: true }]),
    ).toBeNull();
    expect(liveCheck(candidate, [])).toBe("session_changed");
  });
});

describe("checkinArm", () => {
  it("is the same for the same client every time", async () => {
    const key = "email:repeat@example.com";
    expect(await checkinArm(key)).toBe(await checkinArm(key));
  });

  it("holds out about 1 in 5 clients", async () => {
    let holdout = 0;
    for (let i = 0; i < 2000; i++) if ((await checkinArm(`email:client${i}@example.com`)) === "holdout") holdout++;
    expect(holdout / 2000).toBeGreaterThan(0.17);
    expect(holdout / 2000).toBeLessThan(0.23);
  });
});

describe("tokens", () => {
  it("makes random 32-character tokens the response function accepts", () => {
    const a = newCheckinToken();
    const b = newCheckinToken();
    expect(isCheckinToken(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(isCheckinToken("short")).toBe(false);
    expect(isCheckinToken(`${a.slice(0, 31)}!`)).toBe(false);
  });
});

describe("checkinLinks and bookingTarget", () => {
  const token = "A".repeat(32);
  it("links each choice through /check-in with the token", () => {
    const links = checkinLinks(token, { calendarId: 111, service: "couples", therapistBookable: true });
    expect(links.book).toBe(`https://my.fettle.ie/check-in?t=${token}&c=book&therapist=111&service=couples`);
    expect(links.times).toBe(`https://my.fettle.ie/check-in?t=${token}&c=times&service=couples`);
    expect(links.stop).toBe(`https://my.fettle.ie/check-in?t=${token}&c=stop&service=couples`);
  });

  it("drops the book link when the therapist can't be booked", () => {
    expect(checkinLinks(token, { calendarId: 111, service: "individual", therapistBookable: false }).book).toBeNull();
    expect(checkinLinks(token, { calendarId: null, service: "individual", therapistBookable: true }).book).toBeNull();
  });

  it("sends book to the wizard with the therapist, and times without", () => {
    expect(bookingTarget("book", "111", "youth")).toBe("/book?therapist=111&service=youth");
    expect(bookingTarget("times", "111", "youth")).toBe("/book?service=youth");
    expect(bookingTarget("book", "not-a-number", "other")).toBe("/book");
  });
});

describe("small helpers", () => {
  it("reads label names from the session copy", () => {
    expect(labelNames([{ id: 1, name: "Finished" }, { id: 2, name: null }, "x", null])).toEqual(["Finished"]);
    expect(labelNames(null)).toEqual([]);
  });

  it("reads the cap, falling back to 40", () => {
    expect(maxPerRun("25")).toBe(25);
    expect(maxPerRun(undefined)).toBe(40);
    expect(maxPerRun("0")).toBe(40);
    expect(maxPerRun("lots")).toBe(40);
  });

  it("knows which therapists can be booked for which service", () => {
    const rows = [
      { id: 1, name: "Sam Taylor", calendarid: 111, status: "Active", appointmentidindividual: 10, appointmentidcouples: 11, tag1: "Couples" },
      { id: 2, name: "Robin Gone", calendarid: 222, status: "Inactive", appointmentidindividual: 20 },
    ] as TherapistRow[];
    expect([...bookableKeys(rows)].sort()).toEqual(["111:couples", "111:individual"]);
  });
});
