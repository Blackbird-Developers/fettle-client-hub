import { describe, expect, it } from "vitest";
import { type CustomerFollowup, blankFollowup } from "./customerFollowups";
import {
  type LiveSession,
  durationText,
  endedRows,
  liveStatus,
  liveStatusCounts,
  nextBookedBySession,
  nextBookedStepId,
  progressPercent,
  sessionLabel,
  sessionsEndedBetween,
  splitLiveSessions,
} from "./liveSessions";
import { contactedSince } from "./contactSince";

const MIN = 60_000;
const NOW = Date.parse("2026-12-16T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

/** A 50-minute session that ended `endedMinutesAgo` ago (negative: ends later). */
const session = (id: number, endedMinutesAgo: number, patch: Partial<LiveSession> = {}): LiveSession => ({
  id,
  customerKey: `email:client${id}@example.com`,
  name: `Client ${id}`,
  email: `client${id}@example.com`,
  phone: "0870000001",
  kind: "therapy",
  therapist: "Sample Therapist",
  startsAt: NOW - (endedMinutesAgo + 50) * MIN,
  endsAt: NOW - endedMinutesAgo * MIN,
  sessionNumber: 2,
  onBundle: false,
  nextAt: null,
  ...patch,
});
const followup = (s: LiveSession, patch: Partial<CustomerFollowup>): CustomerFollowup => ({
  ...blankFollowup(s.customerKey),
  ...patch,
});

describe("splitLiveSessions", () => {
  it("moves a session from now to ended as the clock passes its end", () => {
    const s = session(1, -1);
    expect(splitLiveSessions([s], NOW).inSession).toEqual([s]);
    const later = splitLiveSessions([s], NOW + MIN);
    expect(later.inSession).toEqual([]);
    expect(later.ended).toEqual([s]);
  });

  it("orders each list for the team: ending soonest, ended latest, starting soonest", () => {
    const all = [session(1, -30), session(2, -5), session(3, 90), session(4, 2), session(5, -200), session(6, -100)];
    const feed = splitLiveSessions(all, NOW);
    expect(feed.inSession.map((s) => s.id)).toEqual([2, 1]);
    expect(feed.ended.map((s) => s.id)).toEqual([4, 3]);
    expect(feed.upcoming.map((s) => s.id)).toEqual([6, 5]);
  });

  it("lists a client with two ended sessions once, and drops sessions after 24 hours", () => {
    const first = session(1, 300, { customerKey: "email:a@example.com" });
    const second = session(2, 60, { customerKey: "email:a@example.com" });
    expect(splitLiveSessions([first, second, session(3, 24 * 60)], NOW).ended.map((s) => s.id)).toEqual([2]);
  });
});

describe("contact since the session", () => {
  const s = session(1, 10);

  it("only counts contact since the session started", () => {
    const before = followup(s, { contacted: true, contacted_at: iso(s.startsAt - MIN) });
    const after = followup(s, { contacted: true, contacted_at: iso(s.endsAt + MIN) });
    expect(contactedSince(before, s.startsAt)).toBeNull();
    expect(contactedSince(after, s.startsAt)).toBe(s.endsAt + MIN);
    expect(liveStatus(s, before)).toBe("to_contact");
    expect(liveStatus(s, after)).toBe("contacted");
    expect(liveStatus(s, undefined)).toBe("to_contact");
  });

  it("counts a logged outcome such as No answer, unless it was cleared", () => {
    const at = iso(s.endsAt + MIN);
    expect(liveStatus(s, followup(s, { outcome: "no_answer", outcome_at: at, last_attempt_at: at }))).toBe("contacted");
    expect(liveStatus(s, followup(s, { outcome: null, outcome_at: null, last_attempt_at: at }))).toBe("to_contact");
  });

  it("puts anyone with a next session under booked, contacted or not", () => {
    const booked = { ...s, nextAt: NOW + 1000 * MIN };
    expect(liveStatus(booked, followup(s, { contacted: true, contacted_at: iso(NOW) }))).toBe("booked");
  });
});

describe("endedRows", () => {
  it("keeps a client contacted moments ago under To contact, then lets them go", () => {
    const s = session(1, 10);
    const byKey = new Map([[s.customerKey, followup(s, { contacted: true, contacted_at: iso(NOW) })]]);
    expect(endedRows([s], byKey, "to_contact", NOW + MIN)).toEqual([s]);
    expect(endedRows([s], byKey, "to_contact", NOW + 2 * MIN)).toEqual([]);
    expect(endedRows([s], byKey, "contacted", NOW + MIN)).toEqual([s]);
    // The count moves straight away.
    expect(liveStatusCounts([s], byKey)).toEqual({ to_contact: 0, contacted: 1, booked: 0 });
  });
});

describe("nextBookedBySession", () => {
  const booked = { nextAt: NOW + 7 * 24 * 60 * MIN };

  it("splits next bookings by the session each client just had", () => {
    const steps = nextBookedBySession([
      session(1, 5, { sessionNumber: 1, ...booked }),
      session(2, 6, { sessionNumber: 1 }),
      session(3, 7, { sessionNumber: 1 }),
      session(4, 8, { sessionNumber: 2, ...booked }),
      session(5, 9, { sessionNumber: 5, ...booked }),
      session(6, 10, { sessionNumber: 14 }),
    ]);
    expect(steps.map((s) => [s.label, s.booked, s.clients])).toEqual([
      ["Session 1 → 2", 1, 3],
      ["Session 2 → 3", 1, 1],
      ["Session 3 → 4", 0, 0],
      ["Session 4 → 5", 0, 0],
      ["Session 5 or later → next", 1, 2],
    ]);
  });

  it("adds other kinds of session only when someone had one", () => {
    const steps = nextBookedBySession([
      session(1, 5, { kind: "intro", sessionNumber: null, ...booked }),
      session(2, 6, { kind: "assessment", sessionNumber: null }),
      session(3, 7, { sessionNumber: null }),
    ]);
    expect(steps.slice(5).map((s) => [s.label, s.booked, s.clients])).toEqual([
      ["Introductory call → next", 1, 1],
      ["Assessment → next", 0, 1],
      ["Therapy, session number not known", 0, 1],
    ]);
    expect(steps.slice(0, 5).every((s) => s.clients === 0)).toBe(true);
  });

  it("puts each session in one box", () => {
    expect(
      [
        session(1, 5, { sessionNumber: 1 }),
        session(2, 5, { sessionNumber: 4 }),
        session(3, 5, { sessionNumber: 30 }),
        session(4, 5, { sessionNumber: null }),
        session(5, 5, { kind: "intro", sessionNumber: null }),
      ].map(nextBookedStepId)
    ).toEqual(["session-1", "session-4", "session-5", "therapy-unknown", "intro"]);
  });

  it("adds up to the Next one booked tile", () => {
    const ended = [session(1, 5, { sessionNumber: 1, ...booked }), session(2, 6, { sessionNumber: 3 })];
    const steps = nextBookedBySession(ended);
    expect(steps.reduce((n, s) => n + s.clients, 0)).toBe(ended.length);
    expect(steps.reduce((n, s) => n + s.booked, 0)).toBe(liveStatusCounts(ended, new Map()).booked);
  });
});

describe("sessionsEndedBetween", () => {
  it("finds sessions that ended since the last check", () => {
    const sessions = [session(1, 0), session(2, 1), session(3, -1)];
    expect(sessionsEndedBetween(sessions, NOW - MIN, NOW).map((s) => s.id)).toEqual([1]);
  });

  it("doesn't alert about sessions that ended while the laptop was asleep", () => {
    expect(sessionsEndedBetween([session(1, 45), session(2, 5)], NOW - 120 * MIN, NOW).map((s) => s.id)).toEqual([2]);
  });
});

describe("labels", () => {
  it("names the session", () => {
    expect(sessionLabel(session(1, 0, { sessionNumber: 1 }))).toBe("First session");
    expect(sessionLabel(session(1, 0, { sessionNumber: 12 }))).toBe("Session 12");
    expect(sessionLabel(session(1, 0, { sessionNumber: null }))).toBe("Therapy");
    expect(sessionLabel(session(1, 0, { kind: "assessment", sessionNumber: null }))).toBe("Assessment");
  });

  it("writes durations", () => {
    expect([20_000, 12 * MIN, 60 * MIN, 185 * MIN].map(durationText)).toEqual([
      "under a minute",
      "12 min",
      "1 h",
      "3 h 5 min",
    ]);
  });

  it("works out how far through a session is", () => {
    const s = session(1, -25);
    expect(progressPercent(s, NOW)).toBe(50);
    expect(progressPercent(s, s.startsAt - MIN)).toBe(0);
    expect(progressPercent(s, s.endsAt + MIN)).toBe(100);
  });
});
