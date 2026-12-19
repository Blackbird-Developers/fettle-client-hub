import {
  Bell,
  Banknote,
  BadgeEuro,
  ChartColumn,
  CalendarSearch,
  ClipboardList,
  Flame,
  HeartHandshake,
  History,
  Inbox,
  Pill,
  TrendingUp,
  Package,
  LayoutDashboard,
  ListChecks,
  Mail,
  MessageSquare,
  Milestone,
  MonitorSmartphone,
  Phone,
  PhoneCall,
  PhoneMissed,
  Radio,
  ReceiptEuro,
  Repeat,
  Settings,
  Star,
  Stethoscope,
  CalendarX,
  UserMinus,
  UserCog,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { PROGRESSION_RANGES } from "../../supabase/functions/admin-customer-insights/logic.ts";

// Sections of the admin area. Drives both the admin sidebar and the /admin
// page; add new admin features here, then place them in the sidebar with
// ADMIN_NAV_TOP or ADMIN_NAV_GROUPS below.
export type AdminSectionId =
  | "overview"
  | "live"
  | "churn"
  | "therapists"
  | "not-booked"
  | "insurance"
  | "receipts"
  | "reconciliation"
  | "revenue"
  | "changes"
  | "inbox"
  | "availability"
  | "therapist-pay"
  | "sales-tasks"
  | "leads"
  | "no-answer"
  | "adoption"
  | "bundles"
  | "email"
  | "psychiatry"
  | "assessments"
  | "progression"
  | "followups"
  | "feedback"
  | "reviews"
  | "activity"
  | "team"
  | "therapist-access"
  | "notifications";

/** A page under a section, e.g. Progression → Session 2–3. */
export interface AdminSubsection {
  /** URL segment after the section, e.g. "2-3". */
  id: string;
  name: string;
  href: string;
  description: string;
}

export interface AdminSection {
  id: AdminSectionId;
  name: string;
  href: string;
  icon: LucideIcon;
  description: string;
  /** Sections with children have no page of their own: they open the first child. */
  children?: AdminSubsection[];
  /** Has a page but no sidebar item (e.g. Notifications, opened from the bell). */
  hidden?: boolean;
}

/** URL segment for the "session N → N+1" view, e.g. 2 → "2-3". */
export function progressionRangeSlug(fromSession: number): string {
  return `${fromSession}-${fromSession + 1}`;
}

/** The "from" session for a progression URL segment, or undefined if it isn't one. */
export function parseProgressionRange(slug: string | undefined): number | undefined {
  return PROGRESSION_RANGES.find((from) => progressionRangeSlug(from) === slug);
}

const PROGRESSION_SUBSECTIONS: AdminSubsection[] = PROGRESSION_RANGES.map((from) => ({
  id: progressionRangeSlug(from),
  name: `Session ${from}–${from + 1}`,
  href: `/admin/progression/${progressionRangeSlug(from)}`,
  description: `Customers who recently completed session ${from}, and whether they've completed or booked session ${from + 1}.`,
}));

const CHURN_SUBSECTIONS: AdminSubsection[] = [
  {
    id: "overview",
    name: "Churn rate",
    href: "/admin/churn/overview",
    description:
      "Clients who had a paid therapy session and then went 30 days with nothing booked: overall, by service and by therapist.",
  },
  {
    id: "cohorts",
    name: "Cohorts",
    href: "/admin/churn/cohorts",
    description:
      "Clients grouped by the month they started, and how many come back each month after. Compare clients who did something with those who didn't.",
  },
  {
    id: "ltv",
    name: "Lifetime value",
    href: "/admin/churn/ltv",
    description:
      "What each month's new clients are worth 6, 12 and 24 months on: sessions, cash and gross profit per client, against what it cost to win them.",
  },
];

const EMAIL_SUBSECTIONS: AdminSubsection[] = [
  {
    id: "hub",
    name: "Hub emails",
    href: "/admin/email/hub",
    description:
      "Every email the hub sends itself: who gets it, how it does (opens, clicks and what people did after) and what it says, shown with made-up sample data.",
  },
  {
    id: "delivery",
    name: "Delivery check",
    href: "/admin/email/delivery",
    description:
      "A check every morning that the hub's emails were delivered, the email jobs ran and Resend is sending. Run it again any time.",
  },
  {
    id: "flows",
    name: "Klaviyo flows",
    href: "/admin/email/flows",
    description:
      "How each automated email flow in Klaviyo is doing: emails sent, opened and clicked, and sessions booked after.",
  },
  {
    id: "campaigns",
    name: "Klaviyo campaigns",
    href: "/admin/email/campaigns",
    description: "How each one-off email campaign sent from Klaviyo did.",
  },
];

export const ADMIN_SECTIONS: AdminSection[] = [
  {
    id: "overview",
    name: "Overview",
    href: "/admin",
    icon: LayoutDashboard,
    description: "Business metrics across sessions, packages and retention.",
  },
  {
    id: "live",
    name: "Live sessions",
    href: "/admin/live",
    icon: Radio,
    description:
      "Sessions happening now, and clients to contact as theirs ends with nothing booked next.",
  },
  {
    id: "churn",
    name: "Churn",
    href: "/admin/churn",
    icon: UserMinus,
    description: "Which clients stop coming, and how each month's new clients keep coming back.",
    children: CHURN_SUBSECTIONS,
  },
  {
    id: "therapists",
    name: "Therapists",
    href: "/admin/therapists",
    icon: Stethoscope,
    description: "Each therapist's retention, churn and sessions per client, against the Fettle average.",
  },
  {
    id: "not-booked",
    name: "Not booked back",
    href: "/admin/not-booked",
    icon: CalendarX,
    description: "Clients who had a session and didn't book their next one within 24 hours, with therapist, sessions and bundle.",
  },
  {
    id: "insurance",
    name: "Insurance",
    href: "/admin/insurance",
    icon: HeartHandshake,
    description:
      "Members' health insurer and plan, as they told us, and whether their therapist's accreditation is one that insurer refunds.",
  },
  {
    id: "receipts",
    name: "Receipts",
    href: "/admin/receipts",
    icon: ReceiptEuro,
    description:
      "Yesterday's sessions and what each client paid, with care team calls left out, ready for insurance receipts.",
  },
  {
    id: "revenue",
    name: "Revenue",
    href: "/admin/revenue",
    icon: TrendingUp,
    description:
      "Stripe revenue less refunds: new clients against recurring, this month so far and its run rate against the monthly target.",
  },
  {
    id: "changes",
    name: "Changes",
    href: "/admin/changes",
    icon: Milestone,
    description:
      "Every website and My Fettle change, with how new clients, bookings, booking forms, revenue and ad spend moved in the 14 days after it.",
  },
  {
    id: "reconciliation",
    name: "Reconciliation",
    href: "/admin/reconciliation",
    icon: BadgeEuro,
    description:
      "Every booked session checked against Stripe: paid, still in time to pay, past the 48-hour deadline, or held and never paid.",
  },
  {
    id: "inbox",
    name: "Inbox",
    href: "/admin/inbox",
    icon: Inbox,
    description: "Live chat with visitors on fettle.ie: reply, assign and close conversations.",
  },
  {
    id: "availability",
    name: "Availability",
    href: "/admin/availability",
    icon: CalendarSearch,
    description: "Who's free and when, to check while you're talking to a client.",
  },
  {
    id: "therapist-pay",
    name: "Therapist pay",
    href: "/admin/therapist-pay",
    icon: Banknote,
    description: "What Fettle pays each therapist per session, used for gross profit on the Overview.",
  },
  {
    id: "sales-tasks",
    name: "Sales tasks",
    href: "/admin/sales-tasks",
    icon: ListChecks,
    description:
      "Courtney's calls for today in priority order: hot leads from her calendar. Unfinished tasks carry over.",
  },
  {
    id: "leads",
    name: "Hot leads",
    href: "/admin/leads",
    icon: Flame,
    description: "People who missed a free Let's Talk call or were quoted, and haven't booked yet.",
  },
  {
    id: "no-answer",
    name: "No answer",
    href: "/admin/no-answer",
    icon: PhoneMissed,
    description: "Customers who didn't pick up, with up to six follow-up attempts scheduled.",
  },
  {
    id: "adoption",
    name: "Portal adoption",
    href: "/admin/adoption",
    icon: MonitorSmartphone,
    description: "Recently active Acuity customers who don't have a My Fettle Hub account.",
  },
  {
    id: "bundles",
    name: "Bundles",
    href: "/admin/bundles",
    icon: Package,
    description: "Session bundles in Acuity: credits used and left, expiry, and who needs a call.",
  },
  {
    id: "email",
    name: "Email",
    href: "/admin/email",
    icon: Mail,
    description: "The emails the hub sends itself, and Klaviyo's flows and campaigns.",
    children: EMAIL_SUBSECTIONS,
  },
  {
    id: "psychiatry",
    name: "Psychiatry",
    href: "/admin/psychiatry",
    icon: Pill,
    description:
      "Psychiatry clients and when they're due a call: 3 weeks after an appointment, to book a follow-up for week 4.",
  },
  {
    id: "assessments",
    name: "Assessments",
    href: "/admin/assessments",
    icon: ClipboardList,
    description: "Assessment clients, the step they've done, and the session they still need booked.",
  },
  {
    id: "progression",
    name: "Progression",
    href: "/admin/progression",
    icon: Repeat,
    description: "How customers progress from one session to the next.",
    children: PROGRESSION_SUBSECTIONS,
  },
  {
    id: "followups",
    name: "Follow-ups",
    href: "/admin/followups",
    icon: PhoneCall,
    description:
      "Customers who'll continue later, due a call 30 days on, and why others aren't continuing.",
  },
  {
    id: "feedback",
    name: "Feedback",
    href: "/admin/feedback",
    icon: MessageSquare,
    description: "Feedback clients have sent from the hub, by category, with a status for each.",
  },
  {
    id: "reviews",
    name: "Reviews",
    href: "/admin/reviews",
    icon: Star,
    description:
      "What clients said about their therapist after a session (therapists don't see these), and the Trustpilot texts.",
  },
  {
    id: "activity",
    name: "Activity log",
    href: "/admin/activity",
    icon: History,
    description: "What each staff member did in the admin area, and when.",
  },
  {
    id: "team",
    name: "Team",
    href: "/admin/team",
    icon: UserPlus,
    description: "Manage who has admin access.",
  },
  {
    id: "therapist-access",
    name: "Therapist access",
    href: "/admin/therapist-access",
    icon: UserCog,
    description:
      "Link a therapist's account to their Acuity calendar. They then sign in at my.fettle.ie and see only that calendar's sessions and booking form answers, never client email addresses or phone numbers.",
  },
  {
    id: "notifications",
    name: "Notifications",
    href: "/admin/notifications",
    icon: Bell,
    description: "Problems the hub flagged for staff, newest first.",
    hidden: true,
  },
];

export function getAdminSection(id: string | undefined): AdminSection | undefined {
  return ADMIN_SECTIONS.find((section) => section.id === (id ?? "overview"));
}

export type AdminRoute =
  | { section: AdminSection; subsection?: AdminSubsection }
  | { redirect: string };

// Pages that moved, so saved links still work: the Klaviyo item became
// Email, with Klaviyo's pages as tabs (14 Dec 2026).
const MOVED_SECTIONS: Record<string, (subsectionId: string | undefined) => string> = {
  klaviyo: (subsectionId) => (subsectionId === "campaigns" ? "/admin/email/campaigns" : "/admin/email/flows"),
};

// Resolves /admin/:section/:subsection to a page, or to where to redirect:
// unknown sections go to the overview, a section with children (or an unknown
// child) opens its first child, and a stray child segment is dropped.
export function resolveAdminRoute(
  sectionId: string | undefined,
  subsectionId: string | undefined
): AdminRoute {
  const moved = sectionId === undefined ? undefined : MOVED_SECTIONS[sectionId];
  if (moved) return { redirect: moved(subsectionId) };
  const section = getAdminSection(sectionId);
  if (!section) return { redirect: "/admin" };
  if (!section.children) {
    return subsectionId === undefined ? { section } : { redirect: section.href };
  }
  const subsection = section.children.find((child) => child.id === subsectionId);
  return subsection ? { section, subsection } : { redirect: section.children[0].href };
}

// The admin sidebar: a few links always shown at the top, then folding
// groups. Every section with a sidebar item sits in exactly one place (a test
// checks this, so a new section can't go missing). Sections with child pages
// (Churn, Email, Progression) show as one link; their pages have tabs.

/** Always shown at the top of the admin sidebar. */
export const ADMIN_NAV_TOP: AdminSectionId[] = ["overview", "live", "inbox", "availability"];

export type AdminNavGroupId = "calls" | "reports" | "admin";

export interface AdminNavGroup {
  id: AdminNavGroupId;
  name: string;
  icon: LucideIcon;
  sectionIds: AdminSectionId[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: "calls",
    name: "Call lists",
    icon: Phone,
    sectionIds: ["sales-tasks", "leads", "no-answer", "followups", "not-booked", "psychiatry", "assessments"],
  },
  {
    id: "reports",
    name: "Reports",
    icon: ChartColumn,
    sectionIds: ["revenue", "changes", "churn", "progression", "therapists", "bundles", "reconciliation", "insurance", "adoption", "email"],
  },
  {
    id: "admin",
    name: "Admin",
    icon: Settings,
    sectionIds: ["receipts", "feedback", "reviews", "therapist-pay", "team", "therapist-access", "activity"],
  },
];

/** The sections for these ids, in that order. */
export function adminSectionsByIds(ids: AdminSectionId[]): AdminSection[] {
  return ids.flatMap((id) => ADMIN_SECTIONS.find((section) => section.id === id) ?? []);
}

/** True when `pathname` is the section's page, or one of its child pages. */
export function isAdminSectionActive(section: AdminSection, pathname: string): boolean {
  if (section.id === "overview") return pathname === "/admin" || pathname === "/admin/";
  return pathname === section.href || pathname.startsWith(`${section.href}/`);
}

/** The sidebar group holding the page at `pathname`, if any. */
export function adminNavGroupForPath(pathname: string): AdminNavGroupId | undefined {
  return ADMIN_NAV_GROUPS.find((group) =>
    adminSectionsByIds(group.sectionIds).some((section) => isAdminSectionActive(section, pathname))
  )?.id;
}
