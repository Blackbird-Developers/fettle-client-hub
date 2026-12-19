// Pure logic for the admin Overview's "Booking funnel" tab
// (admin-analytics?action=funnel). Counts the per-session rows from
// admin_funnel_sessions() (booking_funnel_events, filled by
// track-booking-funnel from the website and the hub; see
// docs/BOOKING_FUNNEL_TRACKING.md). No Deno or network imports, so it runs
// under Vitest (funnel.test.ts) and its types are shared with the browser.
//
// How a session is counted:
//   - Each visit belongs to one booking form: its first booking_flow (the
//     booking popup, a service page calendar, a therapist profile, the quiz v2
//     wizard, the hub, ...). See sessionForm().
//   - Each form has its own steps, in its own order (formSteps()): the booking
//     wizard (quiz v2 and the hub) has Date & time before the plan, the popup
//     and the Our Therapists engine have the plan first, and the widgets
//     record fewer steps. Only a form's own steps are shown and counted.
//   - Each session is placed at the furthest step of its form it reached. A
//     step it skipped on the way ("Who it's for" for one-service therapists,
//     the plan for psychologists, "About you" for returning hub clients)
//     counts as passed, so skipped steps never look like drop-offs.
//   - With visits from forms whose steps differ, only the steps every form
//     has are shown: opened, reached payment, booked.
//   - "Book Now clicks" (the /our-therapists card) are not a stage: many
//     visitors land on the booking page straight from ads or links. They
//     open the booking wizard, so they count for it.
//   - Booked = a session booked (booking_completed / the Done step) or a
//     bundle bought in the hub after the website's hand-off.
//   - Test runs (?mock=1, /book-a-session-v1/, local dev) are already left
//     out by the SQL.

import { addDays } from "../admin-customer-insights/logic.ts";
import { type DateRange, daysInRange, dublinDate, isDate, weekStart } from "./logic.ts";

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

export const FUNNEL_STAGES = [
  "opened",
  "started",
  "slot",
  "history",
  "details",
  "plan",
  "review",
  "pay",
  "paid",
  "booked",
] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export const STAGE_LABELS: Record<FunnelStage, string> = {
  opened: "Opened the booking page",
  started: "Pressed Let's begin",
  slot: "Date & time",
  history: "About you",
  details: "Your details",
  plan: "Choose a plan",
  review: "Review",
  pay: "Payment form",
  paid: "Pressed Pay",
  booked: "Booked",
};

const stageIndex = (s: FunnelStage) => FUNNEL_STAGES.indexOf(s);

/** Which stage each marker proves the session reached. */
const MARKER_STAGE: Record<string, FunnelStage> = {
  booking_page_view: "opened",
  "step:intro": "opened",
  "step:who": "started",
  "step:consultation": "started",
  "step:topics": "started",
  "step:focus": "started",
  "step:matches": "started",
  "step:match": "started",
  "step:slot": "slot",
  booking_time_selected: "slot",
  "step:history": "history",
  "step:details": "details",
  // Details passed: the next screen is the plan (or review for psychologists).
  booking_details_submitted: "plan",
  "step:plan": "plan",
  booking_plan_selected: "plan",
  booking_plan_confirmed: "plan",
  booking_bundle_handoff: "plan",
  "step:review": "review",
  booking_payment_initiated: "pay",
  "step:pay": "pay",
  booking_payment_submitted: "paid",
  booking_payment_failed: "paid",
  booking_completed: "booked",
  "step:done": "booked",
  booking_bundle_purchased: "booked",
};

/**
 * Which stage the time spent on a screen belongs to. booking_page_view covers
 * the intro for forms that don't send a step view for it.
 */
const TIMED_STAGE: Record<string, FunnelStage> = {
  booking_page_view: "opened",
  "step:intro": "opened",
  "step:who": "started",
  "step:consultation": "started",
  "step:topics": "started",
  "step:focus": "started",
  "step:matches": "started",
  "step:match": "started",
  "step:slot": "slot",
  "step:history": "history",
  "step:details": "details",
  "step:plan": "plan",
  "step:review": "review",
  "step:pay": "pay",
  booking_payment_failed: "pay",
  booking_payment_submitted: "paid",
};

const MATCHING_MARKERS = ["step:topics", "step:focus", "step:matches", "step:match"];

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type FunnelPath = "therapist" | "matching" | "psychologist";
export const FUNNEL_PATHS: FunnelPath[] = ["therapist", "matching", "psychologist"];
export const FUNNEL_FLOWS = ["website", "hub"] as const;
export type FunnelFlow = (typeof FUNNEL_FLOWS)[number];
export const FUNNEL_DEVICES = ["mobile", "tablet", "desktop"] as const;

export interface FunnelSession {
  startedAt: number;
  flow: FunnelFlow;
  bookingFlow: string | null;
  device: string | null;
  clickTherapist: string | null;
  therapist: string | null;
  service: string | null;
  markers: string[];
  failReasons: string[];
  referralSource: string | null;
  utmSource: string | null;
  /** Seconds per marker, for screens the visitor moved on from. */
  stepSeconds?: Record<string, number>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((s): s is string => s !== null) : []);

/** Marker → seconds; anything that isn't a positive number is dropped. */
function seconds(v: unknown): Record<string, number> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(
    Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] > 0),
  );
}

/** Events stored in booking_funnel_events that are not part of a booking visit. */
export const NOT_A_VISIT: ReadonlySet<string> = new Set(["directory_filter"]);

/** Reads admin_funnel_sessions() output; malformed rows and non-visits are skipped. */
export function parseFunnelRows(raw: unknown): FunnelSession[] {
  if (!Array.isArray(raw)) return [];
  const out: FunnelSession[] = [];
  for (const r of raw) {
    if (!Array.isArray(r) || typeof r[0] !== "number") continue;
    const flow = r[1] === "hub" ? "hub" : r[1] === "website" ? "website" : null;
    if (!flow) continue;
    const markers = strs(r[7]);
    // Search / filter use on /our-therapists has its own ids and is no booking visit.
    if (markers.length > 0 && markers.every((m) => NOT_A_VISIT.has(m))) continue;
    out.push({
      startedAt: r[0],
      flow,
      bookingFlow: str(r[2]),
      device: str(r[3]),
      clickTherapist: str(r[4]),
      therapist: str(r[5]),
      service: str(r[6])?.toLowerCase() ?? null,
      markers,
      failReasons: strs(r[8]),
      referralSource: str(r[9]),
      utmSource: str(r[10]),
      stepSeconds: seconds(r[11]),
    });
  }
  return out;
}

/**
 * Furthest stage reached, or null for a session that never opened a booking
 * form: a Book Now click only, or a bundle bought from the hub's Packages
 * screen with no booking form involved.
 */
export function furthestStage(markers: string[]): FunnelStage | null {
  if (!markers.some((m) => m === "booking_page_view" || m.startsWith("step:"))) return null;
  let best = -1;
  for (const m of markers) {
    const stage = MARKER_STAGE[m];
    if (stage) best = Math.max(best, stageIndex(stage));
  }
  return best < 0 ? null : FUNNEL_STAGES[best];
}

export function sessionPath(s: FunnelSession): FunnelPath {
  if (s.service === "psychologist" || s.markers.includes("step:consultation")) return "psychologist";
  if (s.markers.some((m) => MATCHING_MARKERS.includes(m))) return "matching";
  return "therapist";
}

/** Service for the filter: individual / couples / youth / psychologist, or null if never chosen. */
export function sessionService(s: FunnelSession): string | null {
  if (sessionPath(s) === "psychologist") return "psychologist";
  return s.service;
}

// ---------------------------------------------------------------------------
// Booking forms (booking_flow)
// ---------------------------------------------------------------------------

/** The website's quiz v2 wizard sends quiz_v2_time_first, quiz_v2_details_first, ... */
const QUIZ_V2 = "quiz_v2";
/** Visits with no booking_flow: older events, or a Book Now click only. */
export const UNKNOWN_FORM = "unknown";
/**
 * The website's free call page. It reports only "call booked"
 * (booking_free_call_booked), never a funnel of its own.
 */
export const FREE_CALL_FORM = "website_free_call";
const FORM_NAME = /^[a-z0-9_]{1,64}$/;

/**
 * Which booking form a visit used: its first booking_flow, with the quiz v2
 * variants counted as one form. A visit that moved on to another form counts
 * for the first one.
 */
export function sessionForm(s: FunnelSession): string {
  const flow = s.bookingFlow?.toLowerCase();
  if (!flow) return UNKNOWN_FORM;
  // Book Now on an /our-therapists card goes to the booking wizard
  // (/book-a-session/). The site tracker (snippet 69) tags that click with the
  // Our Therapists engine's name, so without this the wizard visit it starts
  // would count for the engine ("Book Earliest Available") instead.
  if (flow === THERAPISTS_FORM && s.markers.includes("booking_page_redirect")) return QUIZ_V2;
  return flow.startsWith(QUIZ_V2) ? QUIZ_V2 : flow;
}

const THERAPISTS_FORM = "website_therapists";

/** Forms that Book Now clicks lead to (unknown: clicks before 11 December 2026 had no booking_flow). */
const BOOK_NOW_FORMS = new Set([QUIZ_V2, UNKNOWN_FORM]);

// ---------------------------------------------------------------------------
// Steps per booking form
// ---------------------------------------------------------------------------

/** Which steps a form has. Forms with the same steps share a set; "shared" is the mixed view. */
export type StepSetId =
  | "wizard"
  | "popup"
  | "therapists"
  | "service"
  | "insurer"
  | "profile"
  | "assessment"
  | "other"
  | "free_call"
  | "shared";

export interface FunnelStep {
  id: string;
  label: string;
  /** Markers that prove a visit reached this step. */
  markers: readonly string[];
  /** Shown only once a visit in the period has recorded it (the tracker doesn't send it yet). */
  untilRecorded?: boolean;
}

export interface StepSet {
  id: StepSetId;
  /** In the order the visitor sees them. The first is "opened", the last "booked". */
  steps: readonly FunnelStep[];
  /** marker → step id: the screen whose time that marker's step_seconds is. */
  timed: Readonly<Record<string, string>>;
  /** A timed marker listed here counts only for visits that also have the marker given. */
  timedIf?: Readonly<Record<string, string>>;
}

/** The hub's booking wizard and the website's quiz v2 wizard it was modelled on (the same event names). */
const WIZARD: StepSet = {
  id: "wizard",
  steps: FUNNEL_STAGES.map((id) => ({
    id,
    label: STAGE_LABELS[id],
    markers: Object.keys(MARKER_STAGE).filter((m) => MARKER_STAGE[m] === id),
  })),
  timed: TIMED_STAGE,
};

// The website widgets, as the site tracker (Code Snippet 69, booking-tracker/
// in the project folder) reports them. A step is listed only if the widget
// sends an event for it.

/**
 * The booking popup (website_quiz), opened from the header's Explore Pathways
 * menu, the service pages, pricing, a therapist card or the matching quiz:
 * Plans → Time → Details → Payment. A bundle sends the visitor to My Fettle
 * from the plans. The Details screen sends no event yet.
 */
const POPUP: StepSet = {
  id: "popup",
  steps: [
    { id: "opened", label: "Opened the popup", markers: ["booking_page_view", "step:topics"] },
    { id: "plan", label: "Chose a plan", markers: ["booking_plan_selected", "booking_bundle_handoff"] },
    { id: "slot", label: "Date & time", markers: ["step:slot", "booking_no_availability"] },
    { id: "time", label: "Picked a time", markers: ["booking_time_selected"] },
    { id: "details", label: "Your details", markers: ["step:details"], untilRecorded: true },
    { id: "pay", label: "Payment form", markers: ["booking_payment_initiated", "step:pay"] },
    { id: "paid", label: "Pressed Pay", markers: ["booking_payment_submitted", "booking_payment_failed"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {
    booking_page_view: "opened",
    "step:topics": "opened",
    "step:slot": "slot",
    "step:details": "details",
    "step:pay": "pay",
    booking_payment_failed: "pay",
    booking_payment_submitted: "paid",
  },
  // Without a Details event the calendar's time runs on to Pressed Pay.
  timedIf: { "step:slot": "step:details" },
};

/** The Our Therapists booking engine (Book Earliest Available): plan, date, time, details, review, payment. */
const THERAPISTS: StepSet = {
  id: "therapists",
  steps: [
    { id: "opened", label: "Opened the booking form", markers: ["booking_page_view"] },
    { id: "plan", label: "Choose a plan", markers: ["step:plan", "booking_plan_selected"] },
    { id: "slot", label: "Date & time", markers: ["step:slot", "booking_time_selected"] },
    { id: "details", label: "Your details", markers: ["step:details", "booking_details_submitted"] },
    { id: "review", label: "Review", markers: ["step:review"] },
    { id: "pay", label: "Payment form", markers: ["step:pay", "booking_payment_initiated"] },
    { id: "paid", label: "Pressed Pay", markers: ["booking_payment_submitted", "booking_payment_failed"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {
    booking_page_view: "opened",
    "step:plan": "plan",
    "step:slot": "slot",
    "step:details": "details",
    "step:review": "review",
    "step:pay": "pay",
    booking_payment_failed: "pay",
    booking_payment_submitted: "paid",
  },
};

/**
 * The service page calendars: counted from the first step that sends an
 * event (a time picked from the banner, or the details sent; times picked in
 * the calendar itself send none). Pressed Pay is sent for wallets only.
 */
const SERVICE: StepSet = {
  id: "service",
  steps: [
    { id: "opened", label: "Started booking", markers: ["booking_page_view", "booking_time_selected"] },
    { id: "details", label: "Sent their details", markers: ["booking_details_submitted"] },
    { id: "pay", label: "Payment form", markers: ["booking_payment_initiated"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {},
};

/** The insurer pages: counted from the time picked. Pressed Pay is sent for wallets only. */
const INSURER: StepSet = {
  id: "insurer",
  steps: [
    { id: "opened", label: "Picked a time", markers: ["booking_page_view", "booking_time_selected"] },
    { id: "details", label: "Sent their details", markers: ["booking_details_submitted"] },
    { id: "pay", label: "Payment form", markers: ["booking_payment_initiated"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {},
};

/** The therapist profile calendars send no step events: the window opening, the payment form loading, the booking. */
const PROFILE: StepSet = {
  id: "profile",
  steps: [
    { id: "opened", label: "Opened the calendar", markers: ["booking_page_view"] },
    { id: "pay", label: "Payment form", markers: ["booking_payment_initiated"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {},
};

/** The assessment pages: details, payment, Pay pressed, booked. */
const ASSESSMENT: StepSet = {
  id: "assessment",
  steps: [
    { id: "opened", label: "Your details", markers: ["booking_page_view", "step:details"] },
    { id: "pay", label: "Payment form", markers: ["booking_payment_initiated"] },
    { id: "paid", label: "Pressed Pay", markers: ["booking_payment_submitted", "booking_payment_failed"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: { booking_payment_submitted: "paid" },
};

/** Any other form that books (the match quiz, ...): only the booking is reported. */
const OTHER: StepSet = {
  id: "other",
  steps: [
    { id: "opened", label: "Opened a booking form", markers: ["booking_page_view"] },
    { id: "booked", label: "Booked", markers: ["booking_completed"] },
  ],
  timed: {},
};

/** The free care call page reports only the call booked, never a funnel. */
const FREE_CALL: StepSet = { id: "free_call", steps: [], timed: {} };

/** Visits from forms with different steps: only what every form has. Counted by each visit's own form. */
const SHARED: StepSet = {
  id: "shared",
  steps: [
    { id: "opened", label: "Opened a booking form", markers: [] },
    { id: "pay", label: "Reached payment", markers: [] },
    { id: "booked", label: "Booked", markers: [] },
  ],
  timed: {},
};

const FORM_STEPS: Record<string, StepSet> = {
  website_quiz: POPUP,
  [THERAPISTS_FORM]: THERAPISTS,
  website_service: SERVICE,
  website_insurer: INSURER,
  website_profile: PROFILE,
  website_assessment: ASSESSMENT,
  website_other: OTHER,
  [FREE_CALL_FORM]: FREE_CALL,
};

/** A form's steps, as sessionForm() names it. Quiz v2, the hub and older visits use the wizard's. */
export function formSteps(form: string): StepSet {
  return FORM_STEPS[form] ?? WIZARD;
}

/** Index of the furthest step reached, or -1 for a visit that never opened a booking form. */
function furthestIn(steps: readonly FunnelStep[], markers: string[]): number {
  if (!markers.some((m) => m === "booking_page_view" || m.startsWith("step:"))) return -1;
  let best = -1;
  steps.forEach((step, i) => {
    if (step.markers.some((m) => markers.includes(m))) best = i;
  });
  return best;
}

export interface Milestones {
  opened: boolean;
  /** Reached the payment form (or booked, for a form that reports no payment form). */
  pay: boolean;
  booked: boolean;
}

/** What every form has, counted by the visit's own form. */
export function visitMilestones(s: FunnelSession): Milestones {
  const { steps } = formSteps(sessionForm(s));
  const furthest = furthestIn(steps, s.markers);
  const at = (id: string) => {
    const i = steps.findIndex((step) => step.id === id);
    return i >= 0 && furthest >= i;
  };
  return {
    opened: furthest >= 0,
    pay: steps.some((step) => step.id === "pay") ? at("pay") : at("booked"),
    booked: at("booked"),
  };
}

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

export const FUNNEL_MAX_RANGE_DAYS = 366;
/** Ranges up to this many days are drawn per day, longer ones per week. */
export const FUNNEL_DAILY_MAX_DAYS = 31;

export interface FunnelFilters {
  flow: FunnelFlow | null;
  /** A booking form, as sessionForm() names it. */
  form: string | null;
  device: string | null;
  path: FunnelPath | null;
  service: string | null;
  therapist: string | null;
}

export interface FunnelParams {
  range: DateRange;
  filters: FunnelFilters;
}

export function parseFunnelParams(search: URLSearchParams): FunnelParams | string {
  const from = search.get("from");
  const to = search.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return "from and to must be dates, from first";
  const range = { from, to };
  if (daysInRange(range) > FUNNEL_MAX_RANGE_DAYS) return "The date range can be at most one year";

  const flow = search.get("flow");
  if (flow !== null && !(FUNNEL_FLOWS as readonly string[]).includes(flow)) return "flow must be website or hub";
  const form = search.get("form")?.trim().toLowerCase() || null;
  if (form !== null && !FORM_NAME.test(form)) return "form must be a booking form name";
  const device = search.get("device");
  if (device !== null && !(FUNNEL_DEVICES as readonly string[]).includes(device)) return "device must be mobile, tablet or desktop";
  const path = search.get("path");
  if (path !== null && !(FUNNEL_PATHS as string[]).includes(path)) return "path must be therapist, matching or psychologist";
  const service = search.get("service")?.trim().toLowerCase() || null;
  const therapist = search.get("therapist")?.trim() || null;

  return {
    range,
    filters: { flow: flow as FunnelFlow | null, form, device, path: path as FunnelPath | null, service, therapist },
  };
}

/** UTC bounds wide enough to cover the Dublin dates; rows are trimmed exactly by inRange(). */
export function queryBounds(range: DateRange): { from: string; to: string } {
  return { from: `${addDays(range.from, -1)}T00:00:00Z`, to: `${addDays(range.to, 2)}T00:00:00Z` };
}

const inRange = (s: FunnelSession, range: DateRange) => {
  const d = dublinDate(s.startedAt);
  return d >= range.from && d <= range.to;
};

function matches(s: FunnelSession, f: FunnelFilters, ignore: keyof FunnelFilters | null = null): boolean {
  if (ignore !== "flow" && f.flow && s.flow !== f.flow) return false;
  if (ignore !== "form" && f.form && sessionForm(s) !== f.form) return false;
  if (ignore !== "device" && f.device && s.device !== f.device) return false;
  if (ignore !== "path" && f.path && sessionPath(s) !== f.path) return false;
  if (ignore !== "service" && f.service && sessionService(s) !== f.service) return false;
  if (ignore !== "therapist" && f.therapist && (s.therapist ?? s.clickTherapist) !== f.therapist) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export interface StageCount {
  /** The step's id in its form's steps (a FunnelStage for the wizard). */
  stage: string;
  label: string;
  /** Sessions that reached this stage or further. */
  sessions: number;
  /** % of the previous stage (null for the first, or when it had none). */
  fromPrevious: number | null;
  /** % of opened. */
  fromStart: number | null;
  /** Time on this step for visits that moved on from it; null when none were timed. */
  time: { avgSeconds: number; medianSeconds: number; visits: number } | null;
}

export interface TherapistRow {
  therapist: string;
  clicks: number;
  opened: number;
  reachedPayment: number;
  booked: number;
  /** booked / opened, %. */
  conversion: number | null;
  /** Of those who chose them through matching. */
  matched: number;
}

export interface FormRow {
  /** sessionForm(): booking_flow, quiz v2 variants as one. */
  form: string;
  opened: number;
  reachedPayment: number;
  booked: number;
  /** booked / opened, %. */
  conversion: number | null;
  /**
   * Free calls booked: on the free call page itself, or after a visit to this
   * form sent the visitor there ("Can't find a time that suits?").
   */
  callsBooked: number;
}

export interface FunnelPoint {
  key: string;
  opened: number;
  booked: number;
  conversion: number | null;
}

export interface FunnelReport {
  sessions: number;
  bookNowClicks: number;
  /**
   * Whether Book Now clicks lead to what's shown: not for a form they don't
   * open, nor for the hub. Missing from older admin-analytics (it was always shown).
   */
  bookNowApplies: boolean;
  /**
   * Whose steps `stages` are: the form filtered to, the one form all the
   * visits used, or "shared" (only the steps every form has) when they used
   * forms with different steps. Missing from older admin-analytics (wizard).
   */
  stepSet: StepSetId;
  stages: StageCount[];
  /**
   * The step most visitors leave on: the biggest share of those who reached
   * `stage` and never reached `next`.
   */
  biggestDrop: {
    stage: string;
    label: string;
    next: string;
    nextLabel: string;
    lost: number;
    lostPct: number;
  } | null;
  /**
   * Visitors whose furthest step was Date & time, split by what they did
   * there. Hub visits before 1 December 2026 count as "didn't pick a time".
   * All 0 when the steps shown have no Date & time.
   */
  slotExits: { left: number; freeCall: number; pickedTime: number; noTimes: number; noPick: number };
  /**
   * The hub's "Can't find a time that suits?": who opened it, who took another
   * therapist's time (and booked a session), and who went to the free call page
   * (and booked a call, once the website reports it).
   */
  timeHelp: { opened: number; therapist: number; therapistBooked: number; call: number; callBooked: number };
  outcomes: { sessionsBooked: number; bundleHandoffs: number; bundlesBought: number };
  /**
   * One row per booking form, busiest first. Ignores the form filter (all the
   * other filters apply), so the forms can always be compared.
   */
  byForm: FormRow[];
  byPath: { path: FunnelPath; opened: number; booked: number; conversion: number | null }[];
  byDevice: { device: string; opened: number; booked: number; conversion: number | null }[];
  therapists: TherapistRow[];
  failReasons: { reason: string; sessions: number }[];
  referralSources: { source: string; sessions: number }[];
  groupBy: "day" | "week";
  series: FunnelPoint[];
  /** For the filter dropdowns: every value seen in the range (their own filter ignored). */
  options: { therapists: string[]; services: string[]; forms: string[] };
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

function countBy<T extends string>(items: T[]): { key: T; n: number }[] {
  const m = new Map<T, number>();
  for (const k of items) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
}

/**
 * Whose steps to show: the form filtered to, else the one set of steps all
 * the opened visits share, else only what every form has.
 */
function viewSteps(opened: FunnelSession[], form: string | null): StepSet {
  if (form) return formSteps(form);
  const sets = new Set(opened.map((s) => formSteps(sessionForm(s))));
  if (sets.size === 0) return WIZARD;
  return sets.size === 1 ? [...sets][0] : SHARED;
}

/** Average and median time on a step, over the visits that have one. */
function stageTime(sessions: FunnelSession[], set: StepSet, stepId: string): StageCount["time"] {
  const times: number[] = [];
  for (const s of sessions) {
    let total = 0;
    for (const [marker, secs] of Object.entries(s.stepSeconds ?? {})) {
      if (set.timed[marker] !== stepId) continue;
      const needs = set.timedIf?.[marker];
      if (needs && !s.markers.includes(needs)) continue;
      total += secs;
    }
    if (total > 0) times.push(total);
  }
  if (times.length === 0) return null;
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return {
    avgSeconds: Math.round(times.reduce((sum, t) => sum + t, 0) / times.length),
    medianSeconds: Math.round(times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2),
    visits: times.length,
  };
}

export function funnelReport(all: FunnelSession[], params: FunnelParams): FunnelReport {
  const inPeriod = all.filter((s) => inRange(s, params.range));
  const sessions = inPeriod.filter((s) => matches(s, params.filters));

  // Opened, reached payment and booked, each by the visit's own form.
  const own = new Map<FunnelSession, Milestones>();
  const ms = (s: FunnelSession) => {
    let m = own.get(s);
    if (!m) {
      m = visitMilestones(s);
      own.set(s, m);
    }
    return m;
  };
  const opened = sessions.filter((s) => ms(s).opened);

  // The steps shown. A step the tracker doesn't send yet appears once a visit has it.
  const set = viewSteps(opened, params.filters.form);
  const steps = set.steps.filter((step) => !step.untilRecorded || opened.some((s) => step.markers.some((m) => s.markers.includes(m))));
  const furthest = (s: FunnelSession) => {
    if (set.id !== "shared") return furthestIn(steps, s.markers);
    const m = ms(s);
    return m.booked ? 2 : m.pay ? 1 : 0;
  };
  const reachedIndex = new Map(opened.map((s) => [s, furthest(s)]));

  // Stages
  const stages: StageCount[] = [];
  let biggestDrop: FunnelReport["biggestDrop"] = null;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const n = opened.filter((s) => reachedIndex.get(s)! >= i).length;
    const prev = i > 0 ? stages[i - 1].sessions : null;
    stages.push({
      stage: step.id,
      label: step.label,
      sessions: n,
      fromPrevious: prev === null ? null : pct(n, prev),
      fromStart: pct(n, opened.length),
      time: stageTime(opened, set, step.id),
    });
    if (prev !== null && prev > n) {
      const lostPct = Math.round(((prev - n) / prev) * 1000) / 10;
      if (!biggestDrop || lostPct > biggestDrop.lostPct) {
        const left = steps[i - 1];
        biggestDrop = { stage: left.id, label: left.label, next: step.id, nextLabel: step.label, lost: prev - n, lostPct };
      }
    }
  }

  const slotIndex = steps.findIndex((step) => step.id === "slot");
  const leftOnSlot = slotIndex < 0 ? [] : opened.filter((s) => reachedIndex.get(s) === slotIndex);
  const slotExits = { left: leftOnSlot.length, freeCall: 0, pickedTime: 0, noTimes: 0, noPick: 0 };
  for (const { markers } of leftOnSlot) {
    if (markers.includes("booking_time_help_call")) slotExits.freeCall++;
    else if (markers.includes("booking_time_selected")) slotExits.pickedTime++;
    else if (markers.includes("booking_no_availability")) slotExits.noTimes++;
    else slotExits.noPick++;
  }

  const helped = (marker: string) => opened.filter((s) => s.markers.includes(marker));
  const timeHelp = {
    opened: helped("booking_time_help_opened").length,
    therapist: helped("booking_time_help_therapist").length,
    therapistBooked: helped("booking_time_help_therapist").filter((s) => ms(s).booked).length,
    call: helped("booking_time_help_call").length,
    callBooked: helped("booking_time_help_call").filter((s) => s.markers.includes("booking_free_call_booked")).length,
  };

  const booked = (s: FunnelSession) => ms(s).booked;

  // Therapists: clicks by the card clicked, the rest by the therapist the session ended with.
  const rows = new Map<string, TherapistRow>();
  const row = (name: string) => {
    let r = rows.get(name);
    if (!r) {
      r = { therapist: name, clicks: 0, opened: 0, reachedPayment: 0, booked: 0, conversion: null, matched: 0 };
      rows.set(name, r);
    }
    return r;
  };
  for (const s of sessions) {
    if (s.clickTherapist && s.markers.includes("booking_page_redirect")) row(s.clickTherapist).clicks++;
    const name = s.therapist ?? null;
    if (!name || !ms(s).opened) continue;
    const r = row(name);
    r.opened++;
    if (ms(s).pay) r.reachedPayment++;
    if (booked(s)) r.booked++;
    if (sessionPath(s) === "matching") r.matched++;
  }
  const therapists = [...rows.values()]
    .map((r) => ({ ...r, conversion: pct(r.booked, r.opened) }))
    .sort((a, b) => b.opened - a.opened || b.clicks - a.clicks || a.therapist.localeCompare(b.therapist));

  // Booking forms: every form, whatever the form filter says.
  const forms = new Map<string, FormRow>();
  for (const s of inPeriod.filter((s) => matches(s, params.filters, "form"))) {
    const isOpened = ms(s).opened;
    const call = s.markers.includes("booking_free_call_booked");
    if (!isOpened && !call) continue;
    const name = sessionForm(s);
    let r = forms.get(name);
    if (!r) {
      r = { form: name, opened: 0, reachedPayment: 0, booked: 0, conversion: null, callsBooked: 0 };
      forms.set(name, r);
    }
    if (call) r.callsBooked++;
    if (!isOpened) continue;
    r.opened++;
    if (ms(s).pay) r.reachedPayment++;
    if (booked(s)) r.booked++;
  }
  const byForm = [...forms.values()]
    .map((r) => ({ ...r, conversion: pct(r.booked, r.opened) }))
    .sort((a, b) => b.opened - a.opened || b.callsBooked - a.callsBooked || a.form.localeCompare(b.form));

  // Breakdowns
  const byPath = FUNNEL_PATHS.map((path) => {
    const group = opened.filter((s) => sessionPath(s) === path);
    const b = group.filter(booked).length;
    return { path, opened: group.length, booked: b, conversion: pct(b, group.length) };
  });
  const byDevice = (FUNNEL_DEVICES as readonly string[]).map((device) => {
    const group = opened.filter((s) => s.device === device);
    const b = group.filter(booked).length;
    return { device, opened: group.length, booked: b, conversion: pct(b, group.length) };
  });

  const failReasons = countBy(sessions.flatMap((s) => s.failReasons)).map(({ key, n }) => ({ reason: key, sessions: n }));
  const referralSources = countBy(sessions.map((s) => s.referralSource).filter((x): x is string => !!x))
    .map(({ key, n }) => ({ source: key, sessions: n }));

  // Series
  const groupBy = daysInRange(params.range) <= FUNNEL_DAILY_MAX_DAYS ? "day" : "week";
  const keyOf = (date: string) => (groupBy === "day" ? date : weekStart(date));
  const points = new Map<string, FunnelPoint>();
  for (let d = keyOf(params.range.from); d <= params.range.to; d = addDays(d, groupBy === "day" ? 1 : 7)) {
    points.set(d, { key: d, opened: 0, booked: 0, conversion: null });
  }
  for (const s of opened) {
    const p = points.get(keyOf(dublinDate(s.startedAt)));
    if (!p) continue;
    p.opened++;
    if (booked(s)) p.booked++;
  }
  const series = [...points.values()].map((p) => ({ ...p, conversion: pct(p.booked, p.opened) }));

  // Filter options ignore their own filter, so picking one doesn't empty its list.
  const therapistOptions = new Set<string>();
  for (const s of inPeriod.filter((s) => matches(s, params.filters, "therapist"))) {
    if (s.therapist) therapistOptions.add(s.therapist);
    if (s.clickTherapist) therapistOptions.add(s.clickTherapist);
  }
  const serviceOptions = new Set<string>();
  for (const s of inPeriod.filter((s) => matches(s, params.filters, "service"))) {
    const svc = sessionService(s);
    if (svc) serviceOptions.add(svc);
  }

  return {
    sessions: sessions.length,
    bookNowClicks: sessions.filter((s) => s.markers.includes("booking_page_redirect")).length,
    bookNowApplies: params.filters.flow !== "hub" && (params.filters.form === null || BOOK_NOW_FORMS.has(params.filters.form)),
    stepSet: set.id,
    stages,
    biggestDrop,
    slotExits,
    timeHelp,
    outcomes: {
      sessionsBooked: opened.filter((s) => s.markers.includes("booking_completed") || s.markers.includes("step:done")).length,
      bundleHandoffs: opened.filter((s) => s.markers.includes("booking_bundle_handoff")).length,
      bundlesBought: opened.filter((s) => s.markers.includes("booking_bundle_purchased")).length,
    },
    byForm,
    byPath,
    byDevice,
    therapists,
    failReasons,
    referralSources,
    groupBy,
    series,
    options: {
      therapists: [...therapistOptions].sort((a, b) => a.localeCompare(b)),
      services: [...serviceOptions].sort(),
      forms: byForm.map((r) => r.form).sort(),
    },
  };
}
