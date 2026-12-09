import { describe, expect, it } from "vitest";
import {
  type BundleInput,
  type PlanInput,
  type SessionInput,
  ALL_SIGNALS,
  DAY_MS,
  MAX_SIGNALS_CEILING,
  METRICS,
  bundleExpiryStep,
  daysBetween,
  klaviyoEventBody,
  longDate,
  maskEmail,
  nextSessionStep,
  parseBundleRows,
  planSignals,
  readConfig,
  sampleSignals,
  signupUrl,
  therapistFirstName,
} from "./logic.ts";

// Wednesday 9 December 2026, 10:00 in Dublin (winter time = UTC).
const NOW = Date.parse("2026-12-09T10:00:00Z");
const daysAgo = (days: number) => NOW - days * DAY_MS;

let nextId = 1;
function session(email: string, days: number, extra: Partial<SessionInput> = {}): SessionInput {
  return {
    id: nextId++,
    customerKey: `email:${email}`,
    firstName: "Aoife",
    calendar: "Sarah Murphy",
    category: "individual",
    at: daysAgo(days),
    ...extra,
  };
}

/** `count` completed sessions a week apart, the last one `lastDays` ago. */
function history(email: string, count: number, lastDays: number): SessionInput[] {
  return Array.from({ length: count }, (_, i) => session(email, lastDays + (count - 1 - i) * 7));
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
    lastSessionAt: null,
    nextSessionAt: null,
    ...extra,
  };
}

function input(extra: Partial<PlanInput> = {}): PlanInput {
  return {
    now: NOW,
    sessions: [],
    bundles: [],
    portalEmails: new Set(),
    suppressed: new Set(),
    notContinuing: new Set(),
    recentlyInvited: new Set(),
    sent: [],
    config: { signals: new Set(ALL_SIGNALS), max: MAX_SIGNALS_CEILING },
    ...extra,
  };
}

const withAccount = (...emails: string[]) => new Set(emails);

describe("readConfig", () => {
  it("is a dry run with every signal unless told otherwise", () => {
    const config = readConfig(() => undefined);
    expect(config.live).toBe(false);
    expect([...config.signals]).toEqual(ALL_SIGNALS);
    expect(config.max).toBe(MAX_SIGNALS_CEILING);
  });

  it("goes live only on exactly \"true\"", () => {
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_LIVE" ? "TRUE" : undefined)).live).toBe(false);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_LIVE" ? "yes" : undefined)).live).toBe(false);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_LIVE" ? "true" : undefined)).live).toBe(true);
  });

  it("drops unknown signal names and never raises the cap", () => {
    const env: Record<string, string> = { KLAVIYO_SYNC_SIGNALS: "bundle, everything", KLAVIYO_SYNC_MAX: "5000" };
    const config = readConfig((n) => env[n]);
    expect([...config.signals]).toEqual(["bundle"]);
    expect(config.max).toBe(MAX_SIGNALS_CEILING);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_MAX" ? "10" : undefined)).max).toBe(10);
    expect(readConfig((n) => (n === "KLAVIYO_SYNC_SIGNALS" ? "nonsense" : undefined)).signals.size).toBe(0);
  });
});

describe("small helpers", () => {
  it("counts Dublin calendar days", () => {
    expect(daysBetween(Date.parse("2026-12-02T23:30:00Z"), NOW)).toBe(7);
    expect(daysBetween(NOW, Date.parse("2027-01-08T09:00:00Z"))).toBe(30);
  });

  it("writes dates the way the emails show them", () => {
    expect(longDate(Date.parse("2027-01-08T12:00:00Z"))).toBe("8 January 2027");
  });

  it("takes the therapist's first name from the calendar", () => {
    expect(therapistFirstName("Sarah Murphy")).toBe("Sarah");
    expect(therapistFirstName("  Seán Ó Briain")).toBe("Seán");
    expect(therapistFirstName("Room 2")).toBe("Room");
    expect(therapistFirstName("7")).toBeNull();
    expect(therapistFirstName(null)).toBeNull();
  });

  it("masks emails for logs", () => {
    expect(maskEmail("aoife@example.com")).toBe("ao***@example.com");
  });

  it("builds a sign-up link with the email filled in", () => {
    const url = new URL(signupUrl("aoife+x@example.com", "3A"));
    expect(url.origin + url.pathname).toBe("https://my.fettle.ie/signup");
    expect(url.searchParams.get("email")).toBe("aoife+x@example.com");
    expect(url.searchParams.get("utm_source")).toBe("klaviyo");
    expect(url.searchParams.get("utm_content")).toBe("3A");
  });
});

describe("nextSessionStep", () => {
  it("follows the early track for sessions 1 and 2", () => {
    expect(nextSessionStep(2, 6)).toBeNull();
    expect(nextSessionStep(2, 7)).toEqual({ step: "1A", track: "early" });
    expect(nextSessionStep(2, 14)).toEqual({ step: "1B", track: "early" });
    expect(nextSessionStep(2, 28)).toEqual({ step: "1E", track: "early" });
    expect(nextSessionStep(2, 35)).toBeNull();
  });

  it("starts three days later after session 1, behind the live first-session emails", () => {
    expect(nextSessionStep(1, 7)).toBeNull();
    expect(nextSessionStep(1, 10)).toEqual({ step: "1A", track: "early" });
    expect(nextSessionStep(1, 17)).toEqual({ step: "1B", track: "early" });
  });

  it("follows the building track for sessions 3 to 5", () => {
    expect(nextSessionStep(3, 7)).toEqual({ step: "1C", track: "building" });
    expect(nextSessionStep(5, 14)).toEqual({ step: "1D", track: "building" });
    expect(nextSessionStep(4, 30)).toEqual({ step: "1E", track: "building" });
  });

  it("sends established clients one check-in only", () => {
    expect(nextSessionStep(6, 7)).toBeNull();
    expect(nextSessionStep(12, 10)).toEqual({ step: "1F", track: "established" });
    expect(nextSessionStep(12, 28)).toBeNull();
  });

  it("has nothing for someone with no sessions", () => {
    expect(nextSessionStep(0, 7)).toBeNull();
  });
});

describe("bundleExpiryStep", () => {
  it("maps days to expiry onto the three emails", () => {
    expect(bundleExpiryStep(31)).toBeNull();
    expect(bundleExpiryStep(30)).toBe("2A");
    expect(bundleExpiryStep(15)).toBe("2A");
    expect(bundleExpiryStep(14)).toBe("2B");
    expect(bundleExpiryStep(5)).toBe("2C");
    expect(bundleExpiryStep(0)).toBeNull();
    expect(bundleExpiryStep(-3)).toBeNull();
  });
});

describe("planSignals: next session", () => {
  it("signals a client a week after session 2 with nothing booked", () => {
    const { signals } = planSignals(input({ sessions: history("a@x.ie", 2, 7), portalEmails: withAccount("a@x.ie") }));
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ type: "next_session", metric: METRICS.next_session, step: "1A", email: "a@x.ie", firstName: "Aoife" });
    expect(signals[0].properties).toMatchObject({
      step: "1A",
      track: "early",
      session_number: 2,
      days_since_last_session: 7,
      therapist_first_name: "Sarah",
      service: "individual",
      book_url: "https://my.fettle.ie/sessions",
    });
    expect(signals[0].profile).toMatchObject({ hub_sessions_completed: 2, hub_next_session_booked: false, hub_has_portal_account: true });
  });

  it("stops as soon as a session is booked", () => {
    const sessions = [...history("a@x.ie", 2, 7), session("a@x.ie", -3)];
    expect(planSignals(input({ sessions, portalEmails: withAccount("a@x.ie") })).signals).toEqual([]);
  });

  it("never repeats a step it has already sent", () => {
    const sessions = history("a@x.ie", 2, 9);
    const first = planSignals(input({ sessions, portalEmails: withAccount("a@x.ie") })).signals[0];
    const again = planSignals(
      input({
        sessions,
        portalEmails: withAccount("a@x.ie"),
        sent: [{ email: "a@x.ie", dedupeKey: first.dedupeKey, step: "1A", sentAt: daysAgo(6) }],
      })
    );
    expect(again.signals).toEqual([]);
  });

  it("skips the bundle-savings email for someone already holding credits", () => {
    const sessions = history("a@x.ie", 2, 14);
    const bundles = [bundle("a@x.ie", { expiresAt: new Date(NOW + 200 * DAY_MS).toISOString() })];
    expect(planSignals(input({ sessions, bundles, portalEmails: withAccount("a@x.ie") })).signals).toEqual([]);
    expect(planSignals(input({ sessions, portalEmails: withAccount("a@x.ie") })).signals[0].step).toBe("1B");
  });

  it("ignores clients without an email", () => {
    const sessions = [session("x", 7, { customerKey: "phone:353871234567" })];
    expect(planSignals(input({ sessions })).signals).toEqual([]);
  });
});

describe("planSignals: bundles", () => {
  it("signals a bundle with sessions left 30 days before it expires", () => {
    const { signals } = planSignals(input({ bundles: [bundle("a@x.ie")] }));
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({ type: "bundle", metric: METRICS.bundle_expiring, step: "2A", firstName: "Aoife", dedupeKey: "bundle:ABC123:2A" });
    expect(signals[0].properties).toMatchObject({ bundle_name: "6 x Individual Therapy", sessions_left: 3, expires_on: "8 January 2027", days_to_expiry: 30 });
  });

  it("says nothing about a bundle with no sessions left, no expiry or already expired", () => {
    const bundles = [
      bundle("a@x.ie", { code: "A", remainingCredits: 0 }),
      bundle("b@x.ie", { code: "B", expiresAt: null }),
      bundle("c@x.ie", { code: "C", expiresAt: new Date(NOW - 2 * DAY_MS).toISOString() }),
    ];
    expect(planSignals(input({ bundles })).signals).toEqual([]);
  });

  it("puts the bundle before the next-session reminder", () => {
    const { signals } = planSignals(
      input({ sessions: history("a@x.ie", 3, 7), bundles: [bundle("a@x.ie")], portalEmails: withAccount("a@x.ie") })
    );
    expect(signals.map((s) => s.step)).toEqual(["2A"]);
  });

  it("asks what next two days after the last bundle session, only if nothing is lined up", () => {
    const done = bundle("a@x.ie", { remainingCredits: 0, lastSessionAt: new Date(daysAgo(2)).toISOString() });
    const sessions = history("a@x.ie", 6, 2);
    const plan = planSignals(input({ sessions, bundles: [done], portalEmails: withAccount("a@x.ie") }));
    expect(plan.signals.map((s) => s.step)).toEqual(["2D"]);
    expect(plan.signals[0].metric).toBe(METRICS.bundle_completed);

    const booked = [...sessions, session("a@x.ie", -5)];
    expect(planSignals(input({ sessions: booked, bundles: [done], portalEmails: withAccount("a@x.ie") })).signals).toEqual([]);

    const renewed = [done, bundle("a@x.ie", { code: "NEW", expiresAt: new Date(NOW + 300 * DAY_MS).toISOString() })];
    expect(planSignals(input({ sessions, bundles: renewed, portalEmails: withAccount("a@x.ie") })).signals).toEqual([]);
  });
});

describe("planSignals: portal account", () => {
  it("invites a client two days after a session when they have no account", () => {
    const { signals } = planSignals(input({ sessions: history("a@x.ie", 1, 2) }));
    expect(signals.map((s) => s.step)).toEqual(["3A"]);
    expect(String(signals[0].properties.signup_url)).toContain("email=a%40x.ie");
  });

  it("stops once the account exists", () => {
    expect(planSignals(input({ sessions: history("a@x.ie", 1, 2), portalEmails: withAccount("a@x.ie") })).signals).toEqual([]);
  });

  it("sends 3B a week after 3A and 3C two weeks after 3B", () => {
    const sessions = history("a@x.ie", 1, 40);
    const a = { email: "a@x.ie", dedupeKey: "portal:a@x.ie:3A", step: "3A", sentAt: daysAgo(7) };
    expect(planSignals(input({ sessions, sent: [a] })).signals.map((s) => s.step)).toEqual(["3B"]);
    expect(planSignals(input({ sessions, sent: [{ ...a, sentAt: daysAgo(6) }] })).signals).toEqual([]);

    const b = { email: "a@x.ie", dedupeKey: "portal:a@x.ie:3B", step: "3B", sentAt: daysAgo(14) };
    expect(planSignals(input({ sessions, sent: [{ ...a, sentAt: daysAgo(21) }, b] })).signals.map((s) => s.step)).toEqual(["3C"]);

    const c = { email: "a@x.ie", dedupeKey: "portal:a@x.ie:3C", step: "3C", sentAt: daysAgo(30) };
    expect(planSignals(input({ sessions, sent: [{ ...a, sentAt: daysAgo(60) }, { ...b, sentAt: daysAgo(50) }, c] })).signals).toEqual([]);
  });

  it("waits when the hub's own invitation went out recently", () => {
    const plan = planSignals(input({ sessions: history("a@x.ie", 1, 2), recentlyInvited: new Set(["a@x.ie"]) }));
    expect(plan.signals).toEqual([]);
  });

  it("does not start for an old client who never had a recent session", () => {
    expect(planSignals(input({ sessions: history("a@x.ie", 3, 90) })).signals).toEqual([]);
  });
});

describe("planSignals: the rules that keep it polite", () => {
  it("sends one signal per client per run", () => {
    // Due both a next-session reminder (day 7) and, with no account, nothing else that day.
    const sessions = history("a@x.ie", 2, 8);
    const { signals } = planSignals(input({ sessions, bundles: [bundle("a@x.ie")] }));
    expect(signals).toHaveLength(1);
    expect(signals[0].type).toBe("bundle");
  });

  it("holds anyone signalled in the last five days, across flows", () => {
    const sessions = history("a@x.ie", 2, 7);
    const recent = { email: "a@x.ie", dedupeKey: "bundle:OLD:2C", step: "2C", sentAt: daysAgo(4) };
    const held = planSignals(input({ sessions, portalEmails: withAccount("a@x.ie"), sent: [recent] }));
    expect(held.signals).toEqual([]);
    expect(held.held.gap).toBe(1);

    const later = planSignals(input({ sessions, portalEmails: withAccount("a@x.ie"), sent: [{ ...recent, sentAt: daysAgo(5) }] }));
    expect(later.signals.map((s) => s.step)).toEqual(["1A"]);
  });

  it("never signals unsubscribed clients or clients marked Not continuing", () => {
    const sessions = [...history("a@x.ie", 2, 7), ...history("b@x.ie", 2, 7)];
    const plan = planSignals(
      input({
        sessions,
        portalEmails: withAccount("a@x.ie", "b@x.ie"),
        suppressed: new Set(["a@x.ie"]),
        notContinuing: new Set(["email:b@x.ie"]),
      })
    );
    expect(plan.signals).toEqual([]);
    expect(plan.held).toMatchObject({ suppressed: 1, notContinuing: 1 });
  });

  it("respects the cap and the list of switched-on signals", () => {
    const sessions = ["a", "b", "c"].flatMap((n) => history(`${n}@x.ie`, 2, 7));
    const portalEmails = withAccount("a@x.ie", "b@x.ie", "c@x.ie");
    const capped = planSignals(input({ sessions, portalEmails, config: { signals: new Set(ALL_SIGNALS), max: 2 } }));
    expect(capped.signals).toHaveLength(2);
    expect(capped.held.overMax).toBe(1);

    const off = planSignals(input({ sessions, portalEmails, config: { signals: new Set(["bundle"]), max: 100 } }));
    expect(off.signals).toEqual([]);
  });
});

describe("what goes to Klaviyo", () => {
  it("builds an event with a stable unique id and only the planned fields", () => {
    const signal = planSignals(input({ bundles: [bundle("a@x.ie")] })).signals[0];
    const body = klaviyoEventBody(signal, NOW) as {
      data: { type: string; attributes: { unique_id: string; time: string; properties: Record<string, unknown>; metric: { data: { attributes: { name: string } } }; profile: { data: { attributes: Record<string, unknown> } } } };
    };
    expect(body.data.type).toBe("event");
    expect(body.data.attributes.unique_id).toBe("bundle:ABC123:2A");
    expect(body.data.attributes.metric.data.attributes.name).toBe("Fettle Bundle Expiring");
    expect(body.data.attributes.profile.data.attributes).toMatchObject({ email: "a@x.ie", first_name: "Aoife" });
    expect(Object.keys(body.data.attributes.profile.data.attributes).sort()).toEqual(["email", "first_name", "properties"]);
    expect(JSON.stringify(body)).not.toContain("Byrne");
  });

  it("makes one clearly marked sample per step", () => {
    const samples = sampleSignals("test@x.ie", NOW);
    expect(samples.map((s) => s.step)).toEqual(["1A", "1B", "1C", "1D", "1E", "1F", "2A", "2B", "2C", "2D", "3A", "3B", "3C"]);
    expect(samples.every((s) => s.email === "test@x.ie" && s.properties.test === true)).toBe(true);
  });
});

describe("parseBundleRows", () => {
  it("keeps well-formed rows and drops the rest", () => {
    const rows = parseBundleRows([
      { code: "A", email: "a@x.ie", name: "Aoife", bundleName: "3 x Youth", totalCredits: 3, remainingCredits: 1, expiresAt: "2027-01-01T00:00:00Z", lastSessionAt: null, nextSessionAt: null },
      { code: "B" },
      null,
      "nope",
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "A", remainingCredits: 1, bundleName: "3 x Youth" });
    expect(parseBundleRows(undefined)).toEqual([]);
  });
});
