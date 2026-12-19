import { describe, expect, it } from "vitest";
import {
  ADMIN_NAV_GROUPS,
  ADMIN_NAV_TOP,
  ADMIN_SECTIONS,
  adminNavGroupForPath,
  getAdminSection,
  isAdminSectionActive,
  parseProgressionRange,
  progressionRangeSlug,
  resolveAdminRoute,
} from "./adminNavigation";

const progression = ADMIN_SECTIONS.find((section) => section.id === "progression")!;

describe("progression navigation", () => {
  it("lists Session 1–2 to 4–5 under Progression", () => {
    expect(progression.children?.map((child) => [child.name, child.href])).toEqual([
      ["Session 1–2", "/admin/progression/1-2"],
      ["Session 2–3", "/admin/progression/2-3"],
      ["Session 3–4", "/admin/progression/3-4"],
      ["Session 4–5", "/admin/progression/4-5"],
    ]);
  });

  it("maps range slugs to the from-session and back", () => {
    expect(progressionRangeSlug(2)).toBe("2-3");
    expect(parseProgressionRange("1-2")).toBe(1);
    expect(parseProgressionRange("4-5")).toBe(4);
    expect(parseProgressionRange("5-6")).toBeUndefined();
    expect(parseProgressionRange("2-4")).toBeUndefined();
    expect(parseProgressionRange(undefined)).toBeUndefined();
  });

  it("gives only Churn, Email and Progression a submenu", () => {
    expect(ADMIN_SECTIONS.filter((s) => s.children).map((s) => s.id)).toEqual(["churn", "email", "progression"]);
  });

  it("opens Email on Hub emails, with the delivery check and Klaviyo flows and campaigns beside it", () => {
    expect(resolveAdminRoute("email", undefined)).toEqual({ redirect: "/admin/email/hub" });
    expect(ADMIN_SECTIONS.find((s) => s.id === "email")?.children?.map((c) => [c.id, c.name])).toEqual([
      ["hub", "Hub emails"],
      ["delivery", "Delivery check"],
      ["flows", "Klaviyo flows"],
      ["campaigns", "Klaviyo campaigns"],
    ]);
    expect(resolveAdminRoute("email", "campaigns")).toMatchObject({
      section: { id: "email" },
      subsection: { id: "campaigns" },
    });
  });

  it("sends saved Klaviyo links to the same Klaviyo page under Email", () => {
    expect(resolveAdminRoute("klaviyo", undefined)).toEqual({ redirect: "/admin/email/flows" });
    expect(resolveAdminRoute("klaviyo", "flows")).toEqual({ redirect: "/admin/email/flows" });
    expect(resolveAdminRoute("klaviyo", "campaigns")).toEqual({ redirect: "/admin/email/campaigns" });
    expect(resolveAdminRoute("klaviyo", "nope")).toEqual({ redirect: "/admin/email/flows" });
  });
});

describe("resolveAdminRoute", () => {
  it("opens the overview at /admin", () => {
    expect(resolveAdminRoute(undefined, undefined)).toMatchObject({
      section: { id: "overview" },
    });
  });

  it("opens plain sections and drops stray sub-paths", () => {
    expect(resolveAdminRoute("adoption", undefined)).toMatchObject({ section: { id: "adoption" } });
    expect(resolveAdminRoute("followups", undefined)).toMatchObject({ section: { id: "followups" } });
    expect(resolveAdminRoute("team", "extra")).toEqual({ redirect: "/admin/team" });
  });

  it("opens Notifications, which has no sidebar item", () => {
    expect(resolveAdminRoute("notifications", undefined)).toMatchObject({
      section: { id: "notifications", hidden: true },
    });
  });

  it("sends unknown sections to the overview", () => {
    expect(resolveAdminRoute("nope", undefined)).toEqual({ redirect: "/admin" });
    expect(resolveAdminRoute("nope", "1-2")).toEqual({ redirect: "/admin" });
  });

  it("sends /admin/progression and unknown ranges to Session 1–2", () => {
    expect(resolveAdminRoute("progression", undefined)).toEqual({
      redirect: "/admin/progression/1-2",
    });
    expect(resolveAdminRoute("progression", "9-10")).toEqual({
      redirect: "/admin/progression/1-2",
    });
  });

  it("opens each progression range", () => {
    for (const slug of ["1-2", "2-3", "3-4", "4-5"]) {
      expect(resolveAdminRoute("progression", slug)).toMatchObject({
        section: { id: "progression" },
        subsection: { id: slug, href: `/admin/progression/${slug}` },
      });
    }
  });
});

describe("admin sidebar layout", () => {
  const placed = [...ADMIN_NAV_TOP, ...ADMIN_NAV_GROUPS.flatMap((group) => group.sectionIds)];

  it("puts every section with a sidebar item in exactly one place", () => {
    const visible = ADMIN_SECTIONS.filter((section) => !section.hidden).map((section) => section.id);
    expect([...placed].sort()).toEqual([...visible].sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("leaves Notifications, opened from the bell, out of the sidebar", () => {
    expect(placed).not.toContain("notifications");
  });

  it("shows Overview, Live sessions, Inbox and Availability, then Call lists, Reports and Admin", () => {
    expect(ADMIN_NAV_TOP).toEqual(["overview", "live", "inbox", "availability"]);
    expect(ADMIN_NAV_GROUPS.map((group) => [group.name, group.sectionIds])).toEqual([
      ["Call lists", ["sales-tasks", "leads", "no-answer", "followups", "not-booked", "psychiatry", "assessments"]],
      ["Reports", ["revenue", "changes", "churn", "progression", "therapists", "bundles", "reconciliation", "insurance", "adoption", "email"]],
      ["Admin", ["receipts", "feedback", "reviews", "therapist-pay", "team", "therapist-access", "activity"]],
    ]);
  });
});

describe("isAdminSectionActive", () => {
  const section = (id: string) => getAdminSection(id)!;

  it("marks Overview only on /admin itself", () => {
    expect(isAdminSectionActive(section("overview"), "/admin")).toBe(true);
    expect(isAdminSectionActive(section("overview"), "/admin/inbox")).toBe(false);
  });

  it("marks a section on its own page and its child pages", () => {
    expect(isAdminSectionActive(section("churn"), "/admin/churn/cohorts")).toBe(true);
    expect(isAdminSectionActive(section("progression"), "/admin/progression/3-4")).toBe(true);
    expect(isAdminSectionActive(section("team"), "/admin/team")).toBe(true);
  });

  it("doesn't mix up sections whose names start the same", () => {
    expect(isAdminSectionActive(section("therapists"), "/admin/therapist-pay")).toBe(false);
    expect(isAdminSectionActive(section("therapist-pay"), "/admin/therapists")).toBe(false);
  });
});

describe("adminNavGroupForPath", () => {
  it("finds the group holding the page", () => {
    expect(adminNavGroupForPath("/admin/leads")).toBe("calls");
    expect(adminNavGroupForPath("/admin/churn/ltv")).toBe("reports");
    expect(adminNavGroupForPath("/admin/therapist-access")).toBe("admin");
  });

  it("finds none for the top links and pages outside the sidebar", () => {
    expect(adminNavGroupForPath("/admin")).toBeUndefined();
    expect(adminNavGroupForPath("/admin/inbox")).toBeUndefined();
    expect(adminNavGroupForPath("/admin/notifications")).toBeUndefined();
  });
});
