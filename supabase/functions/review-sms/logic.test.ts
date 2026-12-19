import { describe, expect, it } from "vitest";
import { type SessionRow, buildHistories } from "../admin-analytics/logic.ts";
import {
  DAY_MS,
  type ReviewCandidate,
  type ReviewSmsRow,
  type SkipContext,
  dublinHour,
  greetingName,
  irishMobile,
  isGsmText,
  isOptOutToken,
  isSendingHour,
  maxPerRun,
  nationalNumber,
  newOptOutToken,
  optOutUrl,
  parseAudience,
  parseDeliveryStatus,
  parseSendResponse,
  phoneHash,
  replacesDelivery,
  reviewCandidates,
  reviewText,
  senderId,
  skipReason,
  smsParts,
  summariseReviewSms,
  trustpilotUrl,
} from "./logic.ts";

const NOW = Date.parse("2026-12-17T11:00:00Z");
const daysAgo = (days: number, hours = 0) => NOW - days * DAY_MS - hours * 60 * 60 * 1000;
const CARE_TEAM_CALENDAR = 12862331;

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

/** Three sessions a week apart, the third `days` days (and `hours` hours) ago. */
function threeSessions(key: string, days: number, extra: Partial<SessionRow> = {}, hours = 1): SessionRow[] {
  return [
    session(key, daysAgo(days + 14, hours)),
    session(key, daysAgo(days + 7, hours)),
    session(key, daysAgo(days, hours), extra),
  ];
}

const candidatesFor = (rows: SessionRow[]) => reviewCandidates(buildHistories(rows), NOW);

describe("reviewCandidates", () => {
  it("picks clients whose third paid therapy session was 1 to 3 days ago, oldest first", () => {
    const rows = [
      ...threeSessions("email:a@example.com", 1),
      ...threeSessions("email:b@example.com", 3, { category: "couples", calendarId: 222 }),
      ...threeSessions("email:c@example.com", 2),
    ];
    const { candidates, counts } = candidatesFor(rows);
    expect(counts).toEqual({ inWindow: 3, youth: 0, careTeam: 0, unverified: 0 });
    expect(candidates.map((c) => [c.customerKey, c.days, c.sessionNumber, c.service])).toEqual([
      ["email:b@example.com", 3, 3, "couples"],
      ["email:c@example.com", 2, 3, "individual"],
      ["email:a@example.com", 1, 3, "individual"],
    ]);
    expect(candidates[0].calendarId).toBe(222);
  });

  it("leaves out sessions too recent, too old, or not the third", () => {
    const rows = [
      // Third session less than a day ago: tomorrow's run.
      ...threeSessions("email:recent@example.com", 0, {}, 2),
      // Third session four days ago: missed for good.
      ...threeSessions("email:old@example.com", 4),
      // Only two sessions.
      session("email:two@example.com", daysAgo(9)),
      session("email:two@example.com", daysAgo(2)),
      // Fourth session two days ago (the third was long ago).
      ...threeSessions("email:four@example.com", 9),
      session("email:four@example.com", daysAgo(2)),
    ];
    expect(candidatesFor(rows)).toEqual({
      candidates: [],
      counts: { inWindow: 0, youth: 0, careTeam: 0, unverified: 0 },
    });
  });

  it("counts only paid therapy, and never a cancelled session", () => {
    const key = "email:mixed@example.com";
    const rows = [
      session(key, daysAgo(30), { kind: "intro", category: null }),
      session(key, daysAgo(25), { kind: "assessment", category: "assessment" }),
      session(key, daysAgo(20)),
      session(key, daysAgo(15), { canceled: true }),
      session(key, daysAgo(10)),
      session(key, daysAgo(2)),
    ];
    const { candidates } = candidatesFor(rows);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].sessionNumber).toBe(3);
    expect(candidates[0].days).toBe(2);
  });

  it("counts youth sessions towards the number but texts nobody after a youth session", () => {
    const rows = [...threeSessions("email:parent@example.com", 1, { category: "youth" })];
    expect(candidatesFor(rows)).toEqual({
      candidates: [],
      counts: { inWindow: 1, youth: 1, careTeam: 0, unverified: 0 },
    });
  });

  it("leaves out care team calendars and clients with no email", () => {
    const rows = [
      ...threeSessions("email:care@example.com", 1, { calendarId: CARE_TEAM_CALENDAR }),
      ...threeSessions("phone:353871234567", 1),
    ];
    expect(candidatesFor(rows)).toEqual({
      candidates: [],
      counts: { inWindow: 2, youth: 0, careTeam: 1, unverified: 1 },
    });
  });

  it("covers a Friday afternoon session on Monday morning", () => {
    const friday = Date.parse("2026-12-11T15:00:00Z");
    const monday = Date.parse("2026-12-14T11:00:00Z");
    const key = "email:friday@example.com";
    const rows = [session(key, friday - 14 * DAY_MS), session(key, friday - 7 * DAY_MS), session(key, friday)];
    const { candidates } = reviewCandidates(buildHistories(rows), monday);
    expect(candidates.map((c) => c.days)).toEqual([2]);
  });
});

describe("irishMobile and nationalNumber", () => {
  it("reads the usual ways of writing an Irish mobile", () => {
    for (const raw of ["087 123 4567", "0871234567", "+353 87 123 4567", "00353871234567", "+353 (0)87 123 4567", "353-87-1234567"]) {
      expect(irishMobile(raw)).toBe("353871234567");
    }
    expect(nationalNumber("353871234567")).toBe("0871234567");
  });

  it("refuses landlines, foreign numbers and nonsense", () => {
    for (const raw of ["01 913 1090", "+44 7700 900123", "087 123 456", "12345", "", null, undefined, "0821234567"]) {
      expect(irishMobile(raw)).toBeNull();
    }
  });
});

describe("phoneHash", () => {
  it("is a SHA-256 hex digest", async () => {
    const hash = await phoneHash("353871234567");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await phoneHash("353871234567")).toBe(hash);
    expect(await phoneHash("353871234568")).not.toBe(hash);
  });
});

describe("skipReason", () => {
  const candidate: ReviewCandidate = {
    customerKey: "email:a@example.com",
    sessionId: 10,
    sessionAt: daysAgo(1),
    service: "individual",
    calendarId: 111,
    sessionNumber: 3,
    days: 1,
  };
  const ctx = (extra: Partial<SkipContext> = {}): SkipContext => ({
    askedClients: new Set(),
    askedPhones: new Set(),
    phones: new Map([[10, "hash-a"]]),
    suppressed: new Set(),
    consented: new Set(["email:a@example.com"]),
    audience: "consented",
    ...extra,
  });

  it("lets a consented client with a mobile through", () => {
    expect(skipReason(candidate, ctx())).toBeNull();
  });

  it("asks each client and each number only once", () => {
    expect(skipReason(candidate, ctx({ askedClients: new Set(["email:a@example.com"]) }))).toBe("already_asked");
    expect(skipReason(candidate, ctx({ askedPhones: new Set(["hash-a"]) }))).toBe("already_asked");
  });

  it("needs an Irish mobile and a number that hasn't opted out", () => {
    expect(skipReason(candidate, ctx({ phones: new Map([[10, null]]) }))).toBe("no_mobile");
    expect(skipReason(candidate, ctx({ phones: new Map() }))).toBe("no_mobile");
    expect(skipReason(candidate, ctx({ suppressed: new Set(["hash-a"]) }))).toBe("suppressed");
  });

  it("needs marketing consent unless the audience is everyone", () => {
    expect(skipReason(candidate, ctx({ consented: new Set() }))).toBe("no_consent");
    expect(skipReason(candidate, ctx({ consented: new Set(), audience: "everyone" }))).toBeNull();
  });
});

describe("settings", () => {
  it("reads the audience, defaulting to consented", () => {
    expect(parseAudience("everyone")).toBe("everyone");
    expect(parseAudience(" Everyone ")).toBe("everyone");
    expect(parseAudience("all")).toBe("consented");
    expect(parseAudience(undefined)).toBe("consented");
  });

  it("reads the cap", () => {
    expect(maxPerRun("50")).toBe(50);
    expect(maxPerRun("0")).toBe(30);
    expect(maxPerRun("abc")).toBe(30);
    expect(maxPerRun(undefined)).toBe(30);
  });

  it("only takes an https Trustpilot link short enough for one text", () => {
    expect(trustpilotUrl(" https://ie.trustpilot.com/evaluate/fettle.ie ")).toBe(
      "https://ie.trustpilot.com/evaluate/fettle.ie",
    );
    expect(trustpilotUrl("https://www.trustpilot.com/review/fettle.ie")).toBe(
      "https://www.trustpilot.com/review/fettle.ie",
    );
    expect(trustpilotUrl("http://www.trustpilot.com/review/fettle.ie")).toBeNull();
    expect(trustpilotUrl("https://trustpilot.com.example.com/review")).toBeNull();
    expect(trustpilotUrl("https://www.trustpilot.com/evaluate/fettle.ie?utm_source=sms&utm_medium=text&x=1")).toBeNull();
    expect(trustpilotUrl("")).toBeNull();
  });

  it("takes a sender name of up to 11 letters and digits", () => {
    expect(senderId("FettleIE")).toBe("FettleIE");
    expect(senderId("Fettle Ireland")).toBe("Fettle");
    expect(senderId(undefined)).toBe("Fettle");
  });
});

describe("opt-out tokens", () => {
  it("are 16 random characters", () => {
    const a = newOptOutToken();
    expect(isOptOutToken(a)).toBe(true);
    expect(newOptOutToken()).not.toBe(a);
    expect(isOptOutToken("short")).toBe(false);
    expect(isOptOutToken(undefined)).toBe(false);
    expect(optOutUrl(a)).toBe(`https://my.fettle.ie/stop/${a}`);
  });
});

describe("the text", () => {
  const TP = "https://www.trustpilot.com/evaluate/fettle.ie";
  const STOP = optOutUrl("AbCdEfGhIjKlMnOp");

  it("fits one part with a first name, and says nothing about therapy", () => {
    const text = reviewText({ firstName: "sam", trustpilotUrl: TP, optOutUrl: STOP });
    expect(text).toEqual({
      text: `Hi Sam, would you review Fettle on Trustpilot? ${TP} Opt out: ${STOP}`,
      parts: 1,
      named: true,
    });
    expect(text.text).not.toMatch(/therap|session|counsel|star|5/i);
    expect([...text.text].length).toBeLessThanOrEqual(160);
  });

  it("drops a name that would break the one-part limit", () => {
    // A fada isn't in the GSM alphabet, so the whole text would drop to 70 a part.
    const fada = reviewText({ firstName: "Siobhán", trustpilotUrl: TP, optOutUrl: STOP });
    expect(fada.named).toBe(false);
    expect(fada.text.startsWith("Hi, would you review")).toBe(true);
    expect(fada.parts).toBe(1);
    // With a longer Trustpilot link, a long name no longer fits but a short one does.
    const longLink = "https://uk.trustpilot.com/evaluate/fettle.ie?utm_medium=sms1";
    expect(reviewText({ firstName: "Bartholomew", trustpilotUrl: longLink, optOutUrl: STOP })).toMatchObject({
      named: false,
      parts: 1,
    });
    expect(reviewText({ firstName: "Sam", trustpilotUrl: longLink, optOutUrl: STOP }).named).toBe(true);
  });

  it("keeps names with GSM accents such as é", () => {
    expect(reviewText({ firstName: "Renée", trustpilotUrl: TP, optOutUrl: STOP }).named).toBe(true);
  });

  it("uses only the first word of a name, and nothing odd", () => {
    expect(greetingName("mary kate")).toBe("Mary");
    expect(greetingName("O'Neill")).toBe("O'Neill");
    expect(greetingName("  ")).toBeNull();
    expect(greetingName("123")).toBeNull();
    expect(greetingName(null)).toBeNull();
  });

  it("counts parts the way phones do", () => {
    expect(smsParts("a".repeat(160))).toBe(1);
    expect(smsParts("a".repeat(161))).toBe(2);
    expect(smsParts("á".repeat(70))).toBe(1);
    expect(smsParts("á".repeat(71))).toBe(2);
    expect(isGsmText("Hi Renée, £5 @ home")).toBe(true);
    expect(isGsmText("Hi Siobhán")).toBe(false);
    expect(isGsmText("Hi “Sam”")).toBe(false);
  });
});

describe("Sendmode answers", () => {
  it("reads a send", () => {
    expect(parseSendResponse(200, { status: "OK", statusCode: 0 })).toEqual({ ok: true, error: null });
    expect(parseSendResponse(200, { status: "INVALID_MOBILE_NUMBER", statusCode: 11, error: "x" })).toEqual({
      ok: false,
      error: "sendmode_11",
    });
    expect(parseSendResponse(500, null)).toEqual({ ok: false, error: "http_500" });
    expect(parseSendResponse(200, "<html>")).toEqual({ ok: false, error: "sendmode_unexpected" });
  });

  it("reads delivery report statuses", () => {
    expect(parseDeliveryStatus("DELIVRD")).toBe("delivered");
    expect(parseDeliveryStatus("DISPATCHED")).toBe("dispatched");
    expect(parseDeliveryStatus("EXPIRED")).toBe("expired");
    expect(parseDeliveryStatus("UNDELIV")).toBe("undelivered");
    expect(parseDeliveryStatus("REJECTD")).toBe("rejected");
    expect(parseDeliveryStatus("OPTED OUT - BLOCKED")).toBe("blocked");
    expect(parseDeliveryStatus("SOMETHING")).toBeNull();
    expect(parseDeliveryStatus(null)).toBeNull();
  });

  it("never lets a late 'dispatched' replace a final report", () => {
    expect(replacesDelivery(null, "dispatched")).toBe(true);
    expect(replacesDelivery("dispatched", "delivered")).toBe(true);
    expect(replacesDelivery("delivered", "dispatched")).toBe(false);
    expect(replacesDelivery("expired", "delivered")).toBe(true);
  });
});

describe("sending hours", () => {
  it("texts only from 09:00 to 20:00 Irish time, summer and winter", () => {
    expect(dublinHour(Date.parse("2026-12-17T11:00:00Z"))).toBe(11);
    expect(dublinHour(Date.parse("2026-07-17T11:00:00Z"))).toBe(12);
    expect(isSendingHour(Date.parse("2026-12-17T08:59:00Z"))).toBe(false);
    expect(isSendingHour(Date.parse("2026-12-17T09:00:00Z"))).toBe(true);
    expect(isSendingHour(Date.parse("2026-07-17T18:59:00Z"))).toBe(true);
    expect(isSendingHour(Date.parse("2026-07-17T19:00:00Z"))).toBe(false);
  });
});

describe("summariseReviewSms", () => {
  const row = (extra: Partial<ReviewSmsRow>): ReviewSmsRow => ({
    createdAt: "2026-12-16T11:00:00Z",
    sentAt: "2026-12-16T11:00:05Z",
    status: "sent",
    delivery: "delivered",
    optedOut: false,
    service: "individual",
    error: null,
    ...extra,
  });

  it("counts the texts since a date", () => {
    const rows = [
      row({}),
      row({ delivery: null }),
      row({ delivery: "dispatched" }),
      row({ delivery: "undelivered", optedOut: true }),
      row({ status: "failed", delivery: null, error: "sendmode_11" }),
      row({ status: "claimed", delivery: null }),
      row({ createdAt: "2026-10-01T11:00:00Z" }),
    ];
    expect(summariseReviewSms(rows, Date.parse("2026-11-17T00:00:00Z"))).toEqual({
      sent: 4,
      failed: 1,
      delivered: 1,
      notDelivered: 1,
      waiting: 2,
      optedOut: 1,
    });
  });
});
