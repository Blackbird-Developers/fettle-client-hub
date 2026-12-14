import { describe, expect, it } from "vitest";
import {
  type AdminInsuranceRow,
  answerFromCalculatorLink,
  type InsuranceAnswer,
  answerFromRow,
  countByInsurer,
  coverSentence,
  insurerName,
  isPromptSnoozed,
  isSnoozedUntil,
  parseAdminInsuranceRows,
  promptSnoozedUntil,
  recognitionFor,
  rowFromAnswer,
  snoozePrompt,
} from "./insurance";

const answer = (over: Partial<InsuranceAnswer> = {}): InsuranceAnswer => ({
  insurer: "laya",
  insurerOther: null,
  planName: "Prime",
  planListed: true,
  mainPolicyHolder: true,
  renewalMonth: 3,
  ...over,
});

describe("rowFromAnswer", () => {
  it("saves a listed plan with our spelling of its name", () => {
    expect(rowFromAnswer(answer({ planName: "  prime " }), "u1", "profile")).toEqual({
      user_id: "u1",
      insurer: "laya",
      insurer_other: null,
      plan_name: "Prime",
      plan_listed: true,
      main_policy_holder: true,
      renewal_month: 3,
      source: "profile",
    });
  });

  it("keeps a typed plan as typed, tidied", () => {
    const row = rowFromAnswer(answer({ planName: "  Work   scheme ", planListed: false }), "u1", "dashboard");
    expect(row.plan_name).toBe("Work scheme");
    expect(row.plan_listed).toBe(false);
  });

  it("marks a typed name that matches one of our plans as listed", () => {
    expect(rowFromAnswer(answer({ planName: "inspire access", planListed: false }), "u1", "profile")).toMatchObject({
      plan_name: "Inspire Access",
      plan_listed: true,
    });
  });

  it("saves nothing else for no insurance", () => {
    expect(rowFromAnswer(answer({ insurer: "none" }), "u1", "booking")).toEqual({
      user_id: "u1",
      insurer: "none",
      insurer_other: null,
      plan_name: null,
      plan_listed: false,
      main_policy_holder: null,
      renewal_month: null,
      source: "booking",
    });
  });

  it("keeps the insurer's name only for another insurer", () => {
    expect(rowFromAnswer(answer({ insurer: "other", insurerOther: " Acme Health ", planName: "" }), "u1", "profile")).toMatchObject({
      insurer_other: "Acme Health",
      plan_name: null,
      plan_listed: false,
    });
    expect(rowFromAnswer(answer({ insurerOther: "Stray" }), "u1", "profile").insurer_other).toBeNull();
  });

  it("drops a month that isn't one", () => {
    expect(rowFromAnswer(answer({ renewalMonth: 13 }), "u1", "profile").renewal_month).toBeNull();
    expect(rowFromAnswer(answer({ renewalMonth: 0 }), "u1", "profile").renewal_month).toBeNull();
  });
});

describe("answerFromRow", () => {
  it("reads a saved row and ignores rows it can't read", () => {
    expect(
      answerFromRow({
        insurer: "vhi",
        insurer_other: null,
        plan_name: "One Plan",
        plan_listed: true,
        main_policy_holder: false,
        renewal_month: 9,
        updated_at: "2026-12-12T10:00:00Z",
      })
    ).toEqual({
      insurer: "vhi",
      insurerOther: null,
      planName: "One Plan",
      planListed: true,
      mainPolicyHolder: false,
      renewalMonth: 9,
      updatedAt: "2026-12-12T10:00:00Z",
    });
    expect(answerFromRow(null)).toBeNull();
    expect(answerFromRow({ insurer: "bupa" })).toBeNull();
  });
});

describe("coverSentence and insurerName", () => {
  it("describes a listed plan's cover", () => {
    expect(coverSentence(answer())).toBe("Laya Prime pays back up to €40 a session, 20 sessions a year.");
    expect(coverSentence(answer({ insurer: "laya", planName: "Simply Connect Care" }))).toBe(
      "Laya Simply Connect Care doesn't list cover for therapy sessions."
    );
  });

  it("says nothing for a typed plan, another insurer or no insurance", () => {
    expect(coverSentence(answer({ planListed: false }))).toBeNull();
    expect(coverSentence(answer({ insurer: "other", insurerOther: "Acme" }))).toBeNull();
    expect(coverSentence(answer({ insurer: "none" }))).toBeNull();
    expect(coverSentence(null)).toBeNull();
  });

  it("names insurers short or in full", () => {
    expect(insurerName("irish_life")).toBe("Irish Life");
    expect(insurerName("irish_life", null, false)).toBe("Irish Life Health");
    expect(insurerName("other", "Acme Health")).toBe("Acme Health");
    expect(insurerName("other")).toBe("Another insurer");
    expect(insurerName("bupa")).toBe("Unknown");
  });
});

describe("dashboard snooze", () => {
  it("waits 30 days after Not now", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const now = Date.UTC(2026, 11, 12);
    expect(isPromptSnoozed("u1", now, storage)).toBe(false);
    snoozePrompt("u1", now, storage);
    expect(isPromptSnoozed("u1", now + 29 * 86_400_000, storage)).toBe(true);
    expect(isPromptSnoozed("u1", now + 31 * 86_400_000, storage)).toBe(false);
    expect(isPromptSnoozed("u2", now, storage)).toBe(false);
  });
});

describe("admin rows", () => {
  const raw = [
    ["a@x.ie", "Ann", "Byrne", "laya", null, "Prime", true, true, 3, 1765530000000, "profile", 101, "Lisa Kelly", 1765600000000],
    ["b@x.ie", "Bob", null, "vhi", null, null, false, null, null, 1765520000000, "booking", 202, "Sam Doe", 1765500000000],
    ["c@x.ie", null, null, "none", null, null, false, null, null, 1765510000000, "dashboard", null, null, null],
    ["d@x.ie", "Dee", "", "level_health", null, "Gold", false, false, 1, 1765500000000, "profile", 101, "Lisa Kelly", 1765600000000],
    ["bad", null, null, "bupa"],
    "not a row",
  ];
  const rows = parseAdminInsuranceRows(raw);

  it("reads admin_client_insurance() rows and skips bad ones", () => {
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual<AdminInsuranceRow>({
      email: "a@x.ie",
      name: "Ann Byrne",
      insurer: "laya",
      insurerOther: null,
      planName: "Prime",
      planListed: true,
      mainPolicyHolder: true,
      renewalMonth: 3,
      updatedAt: 1765530000000,
      source: "profile",
      calendarId: 101,
      therapist: "Lisa Kelly",
      lastSession: 1765600000000,
    });
    expect(rows[1].name).toBe("Bob");
    expect(rows[2].name).toBe("");
    expect(parseAdminInsuranceRows(null)).toEqual([]);
  });

  it("works out whether the insurer refunds the latest therapist", () => {
    const acc = new Map<number, string | null>([
      [101, "IACPFull"],
      [202, "BABCPFull"],
    ]);
    expect(recognitionFor(rows[0], acc)).toBe("yes");
    expect(recognitionFor(rows[1], acc)).toBe("no");
    expect(recognitionFor(rows[2], acc)).toBe("no-insurance");
    expect(recognitionFor(rows[3], acc)).toBe("unknown");
    expect(recognitionFor({ ...rows[0], calendarId: null }, acc)).toBe("no-therapist");
    expect(recognitionFor({ ...rows[0], calendarId: 999 }, acc)).toBe("unknown");
  });

  it("counts members per insurer with no insurance last", () => {
    expect(countByInsurer([...rows, rows[0]])).toEqual([
      { insurer: "laya", count: 2 },
      { insurer: "vhi", count: 1 },
      { insurer: "level_health", count: 1 },
      { insurer: "none", count: 1 },
    ]);
  });
});

describe("answerFromCalculatorLink", () => {
  it("reads the insurer and a listed plan from the link", () => {
    expect(answerFromCalculatorLink("?insurer=laya&plan=prime")).toEqual({
      insurer: "laya",
      insurerOther: null,
      planName: "Prime",
      planListed: true,
      mainPolicyHolder: null,
      renewalMonth: null,
    });
    expect(answerFromCalculatorLink("?insurer=level_health")).toMatchObject({ insurer: "level_health", planName: null, planListed: false });
    expect(answerFromCalculatorLink("?insurer=vhi&plan=Made%20up")).toMatchObject({ insurer: "vhi", planName: null });
  });

  it("ignores links without an insurer we know", () => {
    expect(answerFromCalculatorLink("")).toBeNull();
    expect(answerFromCalculatorLink("?insurer=bupa")).toBeNull();
    expect(answerFromCalculatorLink("?insurer=none")).toBeNull();
  });
});

describe("dashboard snooze on the profile", () => {
  it("puts the question off for 30 days and lets it back after", () => {
    const now = Date.UTC(2026, 11, 14, 9);
    const until = promptSnoozedUntil(now);
    expect(until).toBe("2027-01-13T09:00:00.000Z");
    expect(isSnoozedUntil(until, now + 29 * 86_400_000)).toBe(true);
    expect(isSnoozedUntil(until, now + 31 * 86_400_000)).toBe(false);
    expect(isSnoozedUntil(null, now)).toBe(false);
    expect(isSnoozedUntil("not a date", now)).toBe(false);
  });
});
