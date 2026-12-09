import { describe, expect, it } from "vitest";
import {
  type BundleInput,
  type ClientState,
  type SessionInput,
  type StateInput,
  DAY_MS,
  MAX_PROFILES_CEILING,
  ENQUIRY_DAYS,
  FREE_CALL,
  METRICS,
  buildStates,
  daysBetween,
  eventsBetween,
  klaviyoEventBody,
  klaviyoProfileBody,
  maskEmail,
  parseBundleRows,
  parseStoredState,
  planSync,
  profileProperties,
  readConfig,
  sampleUpdate,
  signupUrl,
  stageOf,
  stateKey,
  therapistFirstName,
} from "./logic.ts";

// Wednesday 9 December 2026, 10:00 in Dublin (winter time = UTC).
const NOW = Date.parse("2026-12-09T10:00:00Z");
const daysAgo = (days: number) => NOW - days * DAY_MS;
const EMAIL = "a@x.ie";

let nextId = 1;
function session(email: string, days: number, extra: Partial<SessionInput> = {}): SessionInput {
  return { id: nextId++, customerKey: `email:${email}`, firstName: "Aoife", calendar: "Sarah Murphy", category: "individual", at: daysAgo(days), ...extra };
}

function bundle(email: string, extra: Partial<BundleInput> = {}): BundleInput {
  return {
    code: "ABC123",
    email,
    name: "Aoife Byrne",
    bundleName: "6 x Individual Therapy",
    totalCredits: 6,
    remainingCredits: 3,
    expiresAt: new Date(NOW + 30 * DAY_MS).toISOString(),
    ...extra,
  };
}

function input(extra: Partial<StateInput> = {}): StateInput {
  return { now: NOW, sessions: [], bundles: [], portalEmails: new Set(), suppressed: new Set(), notContinuing: new Set(), ...extra };
}

const stateOf = (extra: Partial<StateInput>, email = EMAIL): ClientState => buildStates(input(extra)).get(email)!;

describe("readConfig", () => {
  it("is a dry run unless the flag is exactly \"true\"", () => {
    expect(readConfig(() => undefined)).toEqual({ live: false, max: MAX_PROFILES_CEILING });
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_LIVE" ? "TRUE" : undefined)).live).toBe(false);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_LIVE" ? "true" : undefined)).live).toBe(true);
  });

  it("lets the cap go down, never up", () => {
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_MAX" ? "10" : undefined)).max).toBe(10);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_MAX" ? "5000" : undefined)).max).toBe(MAX_PROFILES_CEILING);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_MAX" ? "lots" : undefined)).max).toBe(MAX_PROFILES_CEILING);
  });
});

describe("small helpers", () => {
  it("counts Dublin calendar days", () => {
    expect(daysBetween(Date.parse("2026-12-02T23:30:00Z"), NOW)).toBe(7);
  });

  it("takes the therapist's first name from the calendar", () => {
    expect(therapistFirstName("Sarah Murphy")).toBe("Sarah");
    expect(therapistFirstName("  Seán Ó Briain")).toBe("Seán");
    expect(therapistFirstName("7")).toBeNull();
    expect(therapistFirstName(null)).toBeNull();
  });

  it("masks emails for logs", () => {
    expect(maskEmail("aoife@example.com")).toBe("ao***@example.com");
  });

  it("builds a sign-up link with the email filled in", () => {
    const url = new URL(signupUrl("aoife+x@example.com"));
    expect(url.origin + url.pathname).toBe("https://my.fettle.ie/signup");
    expect(url.searchParams.get("email")).toBe("aoife+x@example.com");
    expect(url.searchParams.get("utm_source")).toBe("klaviyo");
  });
});

describe("buildStates", () => {
  it("describes a client from their sessions", () => {
    const sessions = [session(EMAIL, 21), session(EMAIL, 14), session(EMAIL, 7, { id: 900 }), session(EMAIL, -3, { id: 901 })];
    expect(stateOf({ sessions, portalEmails: new Set([EMAIL]) })).toEqual({
      first_name: "Aoife",
      sessions_completed: 3,
      last_session_id: 900,
      last_session_date: "2026-12-02",
      therapist_first_name: "Sarah",
      service: "individual",
      next_session_booked: true,
      next_session_id: 901,
      next_session_date: "2026-12-12",
      has_portal_account: true,
      bundle_sessions_left: 0,
      bundle_code: null,
      bundle_name: null,
      bundle_expires_on: null,
      not_continuing: false,
      unsubscribed: false,
      stage: "active",
      intro_call_date: null,
      intro_missed_id: null,
      quoted_id: null,
    });
  });

  it("says no next session and no account when there is neither", () => {
    const state = stateOf({ sessions: [session(EMAIL, 7)] });
    expect(state).toMatchObject({ sessions_completed: 1, next_session_booked: false, next_session_date: null, has_portal_account: false });
  });

  it("adds up usable bundles and talks about the one expiring soonest", () => {
    const bundles = [
      bundle(EMAIL, { code: "LATER", remainingCredits: 2, expiresAt: new Date(NOW + 200 * DAY_MS).toISOString() }),
      bundle(EMAIL, { code: "SOON", remainingCredits: 3 }),
      bundle(EMAIL, { code: "EXPIRED", remainingCredits: 4, expiresAt: new Date(NOW - DAY_MS).toISOString() }),
      bundle(EMAIL, { code: "EMPTY", remainingCredits: 0 }),
    ];
    expect(stateOf({ bundles })).toMatchObject({
      first_name: "Aoife",
      sessions_completed: 0,
      bundle_sessions_left: 5,
      bundle_code: "SOON",
      bundle_name: "6 x Individual Therapy",
      bundle_expires_on: "2027-01-08",
    });
  });

  it("keeps a bundle with no expiry date", () => {
    expect(stateOf({ bundles: [bundle(EMAIL, { expiresAt: null })] })).toMatchObject({ bundle_sessions_left: 3, bundle_expires_on: null });
  });

  it("flags clients who must not be emailed", () => {
    const sessions = [session(EMAIL, 7), session("b@x.ie", 7)];
    const states = buildStates(input({ sessions, suppressed: new Set([EMAIL]), notContinuing: new Set(["email:b@x.ie"]) }));
    expect(states.get(EMAIL)).toMatchObject({ unsubscribed: true, not_continuing: false });
    expect(states.get("b@x.ie")).toMatchObject({ unsubscribed: false, not_continuing: true });
  });

  it("leaves out clients without an email", () => {
    const states = buildStates(input({ sessions: [session("x", 7, { customerKey: "phone:353871234567" })] }));
    expect(states.size).toBe(0);
  });
});

describe("eventsBetween", () => {
  const before = stateOf({ sessions: [session(EMAIL, 8, { id: 1000 })] });

  it("sends nothing the first time a client is seen", () => {
    expect(eventsBetween(EMAIL, null, before, NOW)).toEqual([]);
  });

  it("reports a newly completed session", () => {
    const after = stateOf({ sessions: [session(EMAIL, 8, { id: 1000 }), session(EMAIL, 1, { id: 1001 })] });
    const events = eventsBetween(EMAIL, before, after, NOW);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ metric: METRICS.session_completed, uniqueId: "completed:1001" });
    expect(events[0].properties).toMatchObject({
      session_number: 2,
      session_date: "2026-12-08",
      therapist_first_name: "Sarah",
      service: "individual",
      next_session_booked: false,
      has_portal_account: false,
    });
  });

  it("treats an old session turning up late as history, not news", () => {
    const after = stateOf({ sessions: [session(EMAIL, 30, { id: 999 }), session(EMAIL, 8, { id: 1000 })] });
    expect(eventsBetween(EMAIL, { ...before, sessions_completed: 0 }, after, NOW)).toEqual([]);
  });

  it("reports a booking, once per booking", () => {
    const after = stateOf({ sessions: [session(EMAIL, 8, { id: 1000 }), session(EMAIL, -5, { id: 1002 })] });
    const events = eventsBetween(EMAIL, before, after, NOW);
    expect(events).toEqual([expect.objectContaining({ metric: METRICS.session_booked, uniqueId: "booked:1002" })]);
    expect(events[0].properties).toMatchObject({ session_date: "2026-12-14", next_session_booked: true });
    expect(eventsBetween(EMAIL, after, after, NOW)).toEqual([]);
  });

  it("reports a new portal account", () => {
    const after = { ...before, has_portal_account: true };
    expect(eventsBetween(EMAIL, before, after, NOW)).toEqual([
      expect.objectContaining({ metric: METRICS.account_created, uniqueId: `account:${EMAIL}` }),
    ]);
  });

  it("reports a bundle being used up, but not one that expired", () => {
    const holding = stateOf({ bundles: [bundle(EMAIL)] });
    const empty = stateOf({ bundles: [bundle(EMAIL, { remainingCredits: 0 })] });
    expect(eventsBetween(EMAIL, holding, empty, NOW)).toEqual([
      expect.objectContaining({ metric: METRICS.bundle_used_up, uniqueId: "usedup:ABC123" }),
    ]);
    const lapsed = { ...holding, bundle_expires_on: "2026-12-08" };
    expect(eventsBetween(EMAIL, lapsed, empty, NOW)).toEqual([]);
  });

  it("sends no events for clients who must not be emailed", () => {
    const after = stateOf({ sessions: [session(EMAIL, 8, { id: 1000 }), session(EMAIL, 1, { id: 1003 })] });
    expect(eventsBetween(EMAIL, before, { ...after, unsubscribed: true }, NOW)).toEqual([]);
    expect(eventsBetween(EMAIL, before, { ...after, not_continuing: true }, NOW)).toEqual([]);
  });
});

describe("planSync", () => {
  const states = () => buildStates(input({ sessions: [session(EMAIL, 8, { id: 2000 }), session("b@x.ie", 8, { id: 2001 }), session("c@x.ie", 8, { id: 2002 })] }));

  it("sends everyone the first time, with no events", () => {
    const plan = planSync(states(), new Map(), NOW, 100);
    expect(plan.updates.map((u) => u.email)).toEqual([EMAIL, "b@x.ie", "c@x.ie"]);
    expect(plan.updates.every((u) => u.isNew && u.events.length === 0)).toBe(true);
    expect(plan).toMatchObject({ waiting: 0, unchanged: 0 });
  });

  it("sends nothing when nothing changed", () => {
    const current = states();
    const plan = planSync(current, new Map(current), NOW, 100);
    expect(plan).toEqual({ updates: [], waiting: 0, unchanged: 3 });
  });

  it("sends only the client who changed", () => {
    const stored = new Map(states());
    const current = new Map(stored);
    current.set("b@x.ie", { ...stored.get("b@x.ie")!, has_portal_account: true });
    const plan = planSync(current, stored, NOW, 100);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]).toMatchObject({ email: "b@x.ie", isNew: false });
    expect(plan.updates[0].events.map((e) => e.metric)).toEqual([METRICS.account_created]);
    expect(plan.unchanged).toBe(2);
  });

  it("keeps to the cap, puts clients with events first and leaves the rest for the next run", () => {
    const stored = new Map(states());
    stored.delete(EMAIL); // first time: profile only
    const current = new Map(states());
    current.set("c@x.ie", { ...current.get("c@x.ie")!, has_portal_account: true });
    const plan = planSync(current, stored, NOW, 1);
    expect(plan.updates.map((u) => u.email)).toEqual(["c@x.ie"]);
    expect(plan.waiting).toBe(1);
  });

  it("ignores the order of keys in a stored state", () => {
    const state = states().get(EMAIL)!;
    const shuffled = Object.fromEntries(Object.entries(state).reverse()) as unknown as ClientState;
    expect(stateKey(shuffled)).toBe(stateKey(state));
  });
});

describe("what goes to Klaviyo", () => {
  const state = stateOf({ sessions: [session(EMAIL, 7)], bundles: [bundle(EMAIL)] });

  it("publishes the client's details as profile properties", () => {
    expect(profileProperties(EMAIL, state)).toMatchObject({
      hub_sessions_completed: 1,
      hub_last_session_date: "2026-12-02",
      hub_next_session_booked: false,
      hub_has_portal_account: false,
      hub_bundle_sessions_left: 3,
      hub_bundle_expires_on: "2027-01-08",
      hub_not_continuing: false,
      hub_unsubscribed: false,
    });
    expect(String(profileProperties(EMAIL, state).hub_signup_url)).toContain("email=a%40x.ie");
    expect(profileProperties(EMAIL, { ...state, has_portal_account: true }).hub_signup_url).toBeNull();
  });

  it("sends an email, a first name and those properties, and nothing else", () => {
    const body = klaviyoProfileBody(EMAIL, state) as { data: { type: string; attributes: Record<string, unknown> } };
    expect(body.data.type).toBe("profile");
    expect(Object.keys(body.data.attributes).sort()).toEqual(["email", "first_name", "properties"]);
    expect(JSON.stringify(body)).not.toContain("Byrne");
    expect(JSON.stringify(body)).not.toContain("ABC123");
  });

  it("builds an event Klaviyo can recognise a repeat of", () => {
    const event = { metric: METRICS.session_booked, uniqueId: "booked:5", properties: { session_date: "2026-12-14" } };
    const body = klaviyoEventBody(EMAIL, event, NOW) as {
      data: { attributes: { unique_id: string; metric: { data: { attributes: { name: string } } }; profile: { data: { attributes: Record<string, unknown> } } } };
    };
    expect(body.data.attributes.unique_id).toBe("booked:5");
    expect(body.data.attributes.metric.data.attributes.name).toBe("Hub Session Booked");
    expect(body.data.attributes.profile.data.attributes).toEqual({ email: EMAIL });
  });

  it("makes a clearly marked sample with one of each event", () => {
    const sample = sampleUpdate("test@x.ie", NOW);
    expect(sample.events.map((e) => e.metric)).toEqual(Object.values(METRICS));
    expect(sample.events.every((e) => e.properties.test === true && e.uniqueId.startsWith("test:"))).toBe(true);
  });
});

describe("reading saved data back", () => {
  it("keeps well-formed bundle rows and drops the rest", () => {
    const rows = parseBundleRows([
      { code: "A", email: "a@x.ie", name: "Aoife", bundleName: "3 x Youth", totalCredits: 3, remainingCredits: 1, expiresAt: "2027-01-01T00:00:00Z" },
      { code: "B" },
      null,
      "nope",
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "A", remainingCredits: 1, bundleName: "3 x Youth" });
    expect(parseBundleRows(undefined)).toEqual([]);
  });

  it("treats a stored state it cannot read as never sent", () => {
    const state = stateOf({ sessions: [session(EMAIL, 7)] });
    expect(parseStoredState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseStoredState({ sessions_completed: "3" })).toBeNull();
    expect(parseStoredState(null)).toBeNull();
  });
});

describe("gap flows: stage", () => {
  const paid = (days: number) => session(EMAIL, days);
  const intro = (days: number) => session(EMAIL, days, { kind: FREE_CALL });
  const stage = (sessions: SessionInput[]) => stateOf({ sessions }).stage;

  it("recent free calls only make an enquiry", () => {
    expect(stage([intro(2)])).toBe("enquiry");
    expect(stage([intro(-1)])).toBe("enquiry");
  });
  it("first booked, first done, active", () => {
    expect(stage([intro(10), paid(-3)])).toBe("first_booked");
    expect(stage([paid(5)])).toBe("first_done");
    expect(stage([paid(40), paid(5)])).toBe("active");
    expect(stage([paid(5), paid(-2)])).toBe("active");
  });
  it("lapsed after 30 days, churned after 90", () => {
    expect(stage([paid(60), paid(45)])).toBe("lapsed");
    expect(stage([paid(200)])).toBe("churned");
  });
  it("older callers without kind count as therapy", () => {
    expect(stageOf([{ ...paid(5), kind: undefined }], [], NOW)).toBe("first_done");
  });
  it("is published as hub_stage", () => {
    expect(profileProperties(EMAIL, stateOf({ sessions: [paid(5)] })).hub_stage).toBe("first_done");
  });
});

describe("gap flows: events", () => {
  const base = (sessions: SessionInput[]) => stateOf({ sessions });

  it("a No Show free call sends Intro Call Missed once", () => {
    const call = session(EMAIL, 1, { kind: FREE_CALL });
    const before = base([call]);
    const after = base([{ ...call, labels: ["No Show"] }]);
    expect(eventsBetween(EMAIL, before, after, NOW).map((e) => e.metric)).toEqual([METRICS.intro_missed]);
    expect(eventsBetween(EMAIL, after, after, NOW)).toEqual([]);
  });

  it("a Quoted label sends Hub Quoted", () => {
    const call = session(EMAIL, 1, { kind: FREE_CALL });
    const events = eventsBetween(EMAIL, base([call]), base([{ ...call, labels: ["Quoted"] }]), NOW);
    expect(events.map((e) => e.metric)).toEqual([METRICS.quoted]);
    expect(events[0].uniqueId).toBe(`quoted:${call.id}`);
  });



  it("states saved before these fields existed never start a gap flow", () => {
    const call = session(EMAIL, 1, { kind: FREE_CALL, labels: ["No Show", "Quoted"] });
    const now = base([call]);
    const old = { ...now } as Record<string, unknown>;
    for (const k of ["stage", "intro_call_date", "intro_missed_id", "quoted_id"]) delete old[k];
    const parsed = parseStoredState(old)!;
    expect(eventsBetween(EMAIL, parsed, now, NOW)).toEqual([]);
  });

  it("nothing for unsubscribed clients", () => {
    const call = session(EMAIL, 1, { kind: FREE_CALL });
    const prev = base([call]);
    const next = { ...base([{ ...call, labels: ["No Show"] }]), unsubscribed: true };
    expect(eventsBetween(EMAIL, prev, next, NOW)).toEqual([]);
  });

});

describe("free calls and paid introductory calls", () => {
  const call = (days: number, extra: Partial<SessionInput> = {}) => session(EMAIL, days, { kind: FREE_CALL, ...extra });
  const paidIntro = (days: number) => session(EMAIL, days, { kind: "intro" });

  it("a paid introductory call is a session, as in the hub", () => {
    const state = stateOf({ sessions: [paidIntro(5)] });
    expect(state).toMatchObject({ sessions_completed: 1, stage: "first_done", intro_call_date: null });
  });
  it("a free call never changes the session figures", () => {
    const sessions = [session(EMAIL, 20), session(EMAIL, 6)];
    const without = stateOf({ sessions });
    const withCalls = stateOf({ sessions: [...sessions, call(30), call(-2)] });
    for (const k of ["sessions_completed", "last_session_id", "last_session_date", "therapist_first_name", "next_session_booked", "next_session_id", "stage"] as const) {
      expect(withCalls[k]).toEqual(without[k]);
    }
  });
  it("someone with only a free call is an enquiry with no sessions", () => {
    expect(stateOf({ sessions: [call(3)] })).toMatchObject({ sessions_completed: 0, last_session_id: null, next_session_booked: false, stage: "enquiry" });
  });
  it("an old free call is no longer an enquiry", () => {
    expect(stateOf({ sessions: [call(ENQUIRY_DAYS + 1)] }).stage).toBeNull();
    expect(stateOf({ sessions: [call(ENQUIRY_DAYS)] }).stage).toBe("enquiry");
  });
  it("a missed paid introductory call does not send Intro Call Missed", () => {
    const s = paidIntro(1);
    const events = eventsBetween(EMAIL, stateOf({ sessions: [s] }), stateOf({ sessions: [{ ...s, labels: ["No Show"] }] }), NOW);
    expect(events.map((e) => e.metric)).not.toContain(METRICS.intro_missed);
  });
  it("a held free call sends no Session Completed", () => {
    const c = call(-1);
    const events = eventsBetween(EMAIL, stateOf({ sessions: [c] }), stateOf({ sessions: [{ ...c, at: daysAgo(1) }] }), NOW);
    expect(events).toEqual([]);
  });
});
