import { describe, expect, it } from "vitest";
import {
  type FunnelSession,
  funnelReport,
  furthestStage,
  parseFunnelParams,
  parseFunnelRows,
  queryBounds,
  sessionForm,
  sessionPath,
} from "./funnel.ts";

const T = Date.parse("2026-11-10T12:00:00Z");
const range = { from: "2026-11-01", to: "2026-11-30" };
const NO_FILTERS = { flow: null, form: null, device: null, path: null, service: null, therapist: null };

const WEBSITE_TO = (last: string) => {
  const all = ["booking_page_view", "step:who", "step:slot", "step:history", "step:details", "step:plan", "step:review", "step:pay", "booking_payment_submitted", "booking_completed"];
  return all.slice(0, all.indexOf(last) + 1);
};

function session(over: Partial<FunnelSession> = {}): FunnelSession {
  return {
    startedAt: T,
    flow: "website",
    bookingFlow: "quiz_v2_time_first",
    device: "mobile",
    clickTherapist: "Lisa Kelly",
    therapist: "Lisa Kelly",
    service: "individual",
    markers: ["booking_page_redirect", ...WEBSITE_TO("booking_completed")],
    failReasons: [],
    referralSource: null,
    utmSource: null,
    ...over,
  };
}

describe("parseFunnelRows", () => {
  it("reads the SQL arrays and skips malformed rows", () => {
    const rows = parseFunnelRows([
      [T, "website", "quiz_v2_time_first", "mobile", "Lisa Kelly", "Lisa Kelly", "Couples", ["booking_page_view"], [], "Google", null],
      [T, "app", null, null, null, null, null, [], [], null, null],
      "junk",
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ flow: "website", service: "couples", referralSource: "Google", markers: ["booking_page_view"] });
  });

  it("leaves out search and filter use on /our-therapists, which is no booking visit", () => {
    const rows = parseFunnelRows([
      [T, "website", null, "mobile", null, null, null, ["directory_filter"], [], null, null],
      [T, "website", null, "mobile", null, null, null, ["booking_page_redirect"], [], null, null],
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].markers).toEqual(["booking_page_redirect"]);
  });
});

describe("furthestStage and paths", () => {
  it("counts skipped steps as passed", () => {
    // no "who", no "history" (one-service therapist, returning hub client)
    expect(furthestStage(["booking_page_view", "step:slot", "step:details"])).toBe("details");
  });

  it("puts details_submitted at the plan stage and failures at Pressed Pay", () => {
    expect(furthestStage(["booking_page_view", "booking_details_submitted"])).toBe("plan");
    expect(furthestStage(["booking_page_view", "step:pay", "booking_payment_failed"])).toBe("paid");
  });

  it("leaves out sessions that never opened a booking form", () => {
    expect(furthestStage(["booking_page_redirect"])).toBeNull();
    expect(furthestStage(["booking_bundle_purchased"])).toBeNull();
  });

  it("tells matching and psychologist paths apart", () => {
    expect(sessionPath(session({ markers: ["booking_page_view", "step:topics", "step:matches"] }))).toBe("matching");
    expect(sessionPath(session({ markers: ["booking_page_view", "step:consultation"] }))).toBe("psychologist");
    expect(sessionPath(session())).toBe("therapist");
  });
});

describe("funnelReport", () => {
  const sessions = [
    session(), // booked
    session({ markers: ["booking_page_redirect", ...WEBSITE_TO("step:slot")] }), // left at date & time
    session({ markers: ["booking_page_redirect", ...WEBSITE_TO("step:slot")], device: "desktop" }),
    session({ clickTherapist: "Judith Malone", therapist: "Judith Malone", markers: ["booking_page_redirect", ...WEBSITE_TO("step:pay"), "booking_payment_failed"], failReasons: ["slot_unavailable"] }),
    // website bundle hand-off, then bought in the hub
    session({ markers: [...WEBSITE_TO("step:plan"), "booking_bundle_handoff", "booking_bundle_purchased"], clickTherapist: null }),
    // matching, ends with a suggested therapist
    session({ clickTherapist: null, therapist: "Aoife Byrne", markers: ["booking_page_view", "step:who", "step:topics", "step:matches", "step:slot"] }),
    // outside the range
    session({ startedAt: Date.parse("2026-10-15T12:00:00Z") }),
    // hub Packages purchase with no booking form
    session({ flow: "hub", clickTherapist: null, therapist: null, markers: ["booking_bundle_purchased"] }),
  ];

  const report = funnelReport(sessions, { range, filters: NO_FILTERS });

  it("counts each stage as reached-or-further, from opened", () => {
    const byStage = Object.fromEntries(report.stages.map((s) => [s.stage, s.sessions]));
    // The bundle buyer goes plan → booked, so counts as passing review / pay / paid (skipped on the website).
    expect(byStage).toMatchObject({ opened: 6, started: 6, slot: 6, history: 3, details: 3, plan: 3, review: 3, pay: 3, paid: 3, booked: 2 });
    expect(report.stages[0].fromPrevious).toBeNull();
    expect(report.stages[3]).toMatchObject({ stage: "history", fromPrevious: 50, fromStart: 50 });
  });

  it("puts the biggest drop on the step visitors left, not the one they never reached", () => {
    expect(report.biggestDrop).toMatchObject({ stage: "slot", label: "Date & time", next: "history", nextLabel: "About you", lost: 3, lostPct: 50 });
  });

  it("splits visitors who left on Date & time by what they did there", () => {
    const left = [
      session({ markers: [...WEBSITE_TO("step:slot"), "booking_time_selected"] }),
      session({ markers: [...WEBSITE_TO("step:slot"), "booking_no_availability"] }),
      session({ markers: WEBSITE_TO("step:slot") }),
      session({ markers: WEBSITE_TO("step:slot") }),
      // Picked a time and went on: not a Date & time exit.
      session({ markers: [...WEBSITE_TO("step:history"), "booking_time_selected"] }),
    ];
    expect(funnelReport(left, { range, filters: NO_FILTERS }).slotExits).toEqual({ left: 4, freeCall: 0, pickedTime: 1, noTimes: 1, noPick: 2 });
    expect(report.slotExits).toEqual({ left: 3, freeCall: 0, pickedTime: 0, noTimes: 0, noPick: 3 });
  });

  it("counts what followed \"Can't find a time that suits?\"", () => {
    const r = funnelReport([
      session({ markers: [...WEBSITE_TO("booking_completed"), "booking_time_help_opened", "booking_time_help_therapist"] }),
      session({ markers: [...WEBSITE_TO("step:slot"), "booking_time_help_opened", "booking_time_help_call", "booking_free_call_booked"] }),
      session({ markers: [...WEBSITE_TO("step:slot"), "booking_time_help_opened", "booking_time_help_call", "booking_time_selected"] }),
      session({ markers: [...WEBSITE_TO("step:slot"), "booking_time_help_opened"] }),
    ], { range, filters: NO_FILTERS });
    expect(r.timeHelp).toEqual({ opened: 4, therapist: 1, therapistBooked: 1, call: 2, callBooked: 1 });
    expect(r.slotExits).toEqual({ left: 3, freeCall: 2, pickedTime: 0, noTimes: 0, noPick: 1 });
  });

  it("gives the average and median time per step, adding up a visit's screens", () => {
    const r = funnelReport([
      session({ stepSeconds: { "step:who": 10, "step:topics": 20, "step:slot": 30 } }),
      session({ stepSeconds: { "step:slot": 60 } }),
      session({ stepSeconds: { "step:slot": 300 } }),
      session({ stepSeconds: {} }),
    ], { range, filters: NO_FILTERS });
    const time = (stage: string) => r.stages.find((s) => s.stage === stage)!.time;
    expect(time("started")).toEqual({ avgSeconds: 30, medianSeconds: 30, visits: 1 });
    expect(time("slot")).toEqual({ avgSeconds: 130, medianSeconds: 60, visits: 3 });
    expect(time("booked")).toBeNull();
  });

  it("reads step times, and rows from before they existed", () => {
    const row = [T, "hub", null, null, null, null, null, ["step:slot"], [], null, null];
    const [timed, untimed] = parseFunnelRows([[...row, { "step:slot": 42, bad: "x" }], row]);
    expect(timed.stepSeconds).toEqual({ "step:slot": 42 });
    expect(untimed.stepSeconds).toEqual({});
  });

  it("splits outcomes and leaves the Packages-only purchase out of the funnel", () => {
    expect(report.sessions).toBe(7);
    expect(report.outcomes).toEqual({ sessionsBooked: 1, bundleHandoffs: 1, bundlesBought: 1 });
    expect(report.bookNowClicks).toBe(4);
  });

  it("ranks therapists by sessions, with clicks by card and matched picks", () => {
    const lisa = report.therapists.find((t) => t.therapist === "Lisa Kelly")!;
    expect(lisa).toMatchObject({ clicks: 3, opened: 4, reachedPayment: 2, booked: 2, conversion: 50 });
    expect(report.therapists[0].therapist).toBe("Lisa Kelly");
    expect(report.therapists.find((t) => t.therapist === "Aoife Byrne")).toMatchObject({ opened: 1, matched: 1, clicks: 0 });
    expect(report.therapists.find((t) => t.therapist === "Judith Malone")).toMatchObject({ reachedPayment: 1, booked: 0 });
  });

  it("counts failure reasons, paths and devices", () => {
    expect(report.failReasons).toEqual([{ reason: "slot_unavailable", sessions: 1 }]);
    expect(report.byPath.find((p) => p.path === "matching")).toMatchObject({ opened: 1, booked: 0 });
    expect(report.byDevice.find((d) => d.device === "desktop")).toMatchObject({ opened: 1, booked: 0, conversion: 0 });
  });

  it("draws a daily series for a month", () => {
    expect(report.groupBy).toBe("day");
    expect(report.series).toHaveLength(30);
    expect(report.series.find((p) => p.key === "2026-11-10")).toMatchObject({ opened: 6, booked: 2 });
  });

  it("filters by therapist but keeps the full therapist list for the dropdown", () => {
    const r = funnelReport(sessions, { range, filters: { ...NO_FILTERS, therapist: "Judith Malone" } });
    expect(r.stages[0].sessions).toBe(1);
    expect(r.options.therapists).toEqual(["Aoife Byrne", "Judith Malone", "Lisa Kelly"]);
  });

  it("filters by flow and path", () => {
    expect(funnelReport(sessions, { range, filters: { ...NO_FILTERS, flow: "hub" } }).stages[0].sessions).toBe(0);
    expect(funnelReport(sessions, { range, filters: { ...NO_FILTERS, path: "matching" } }).stages[0].sessions).toBe(1);
  });

  it("handles no data", () => {
    const r = funnelReport([], { range, filters: NO_FILTERS });
    expect(r.biggestDrop).toBeNull();
    expect(r.stages.every((s) => s.sessions === 0 && s.fromStart === null)).toBe(true);
  });

  it("groups by week for long ranges", () => {
    const r = funnelReport(sessions, { range: { from: "2026-09-01", to: "2026-11-30" }, filters: NO_FILTERS });
    expect(r.groupBy).toBe("week");
    expect(r.series[0].key).toBe("2026-08-31");
  });
});

describe("booking forms", () => {
  const SITE = ["booking_page_view", "step:slot", "booking_details_submitted", "booking_payment_initiated", "booking_payment_submitted", "booking_completed"];
  const forms = [
    session({ bookingFlow: "quiz_v2_time_first" }), // booked
    session({ bookingFlow: "quiz_v2_details_first", markers: WEBSITE_TO("step:slot") }),
    session({ bookingFlow: "website_quiz", clickTherapist: null, markers: SITE }), // booked
    session({ bookingFlow: "website_quiz", clickTherapist: null, markers: SITE.slice(0, 4) }), // reached payment
    session({ bookingFlow: "website_quiz", clickTherapist: null, markers: SITE.slice(0, 2), device: "desktop" }),
    session({ bookingFlow: "website_service", clickTherapist: null, markers: SITE.slice(0, 3) }),
    // free call page: no funnel, only the call
    session({ bookingFlow: "website_free_call", clickTherapist: null, therapist: null, markers: ["booking_free_call_booked"] }),
    // hub visit sent to the free call page by "Can't find a time that suits?"
    session({ flow: "hub", bookingFlow: "hub_quiz", clickTherapist: null, markers: ["booking_page_view", "step:slot", "booking_time_help_call", "booking_free_call_booked"] }),
    // older visit with no booking_flow
    session({ bookingFlow: null, clickTherapist: null, markers: ["booking_page_view"] }),
    // Book Now click only: no form
    session({ bookingFlow: null, markers: ["booking_page_redirect"] }),
  ];

  it("names a visit's form from its first booking_flow, quiz v2 variants as one", () => {
    expect(sessionForm(session({ bookingFlow: "quiz_v2_time_first" }))).toBe("quiz_v2");
    expect(sessionForm(session({ bookingFlow: "quiz_v2" }))).toBe("quiz_v2");
    expect(sessionForm(session({ bookingFlow: "Website_Profile" }))).toBe("website_profile");
    expect(sessionForm(session({ bookingFlow: null }))).toBe("unknown");
  });

  it("gives one row per form, busiest first, with free calls on their own", () => {
    const r = funnelReport(forms, { range, filters: NO_FILTERS });
    expect(r.byForm).toEqual([
      { form: "website_quiz", opened: 3, reachedPayment: 2, booked: 1, conversion: 33.3, callsBooked: 0 },
      { form: "quiz_v2", opened: 2, reachedPayment: 1, booked: 1, conversion: 50, callsBooked: 0 },
      { form: "hub_quiz", opened: 1, reachedPayment: 0, booked: 0, conversion: 0, callsBooked: 1 },
      { form: "unknown", opened: 1, reachedPayment: 0, booked: 0, conversion: 0, callsBooked: 0 },
      { form: "website_service", opened: 1, reachedPayment: 0, booked: 0, conversion: 0, callsBooked: 0 },
      { form: "website_free_call", opened: 0, reachedPayment: 0, booked: 0, conversion: null, callsBooked: 1 },
    ]);
    expect(r.options.forms).toEqual(["hub_quiz", "quiz_v2", "unknown", "website_free_call", "website_quiz", "website_service"]);
    // The free call is not a booking, and never opened a funnel.
    expect(r.stages[0].sessions).toBe(8);
    expect(r.stages.at(-1)!.sessions).toBe(2);
  });

  it("filters the tab to one form but keeps every form in the table and the list", () => {
    const r = funnelReport(forms, { range, filters: { ...NO_FILTERS, form: "website_quiz" } });
    expect(r.stages[0].sessions).toBe(3);
    expect(r.stages.find((s) => s.stage === "pay")!.sessions).toBe(2);
    expect(r.stages.at(-1)!.sessions).toBe(1);
    expect(r.byForm.map((f) => f.form)).toContain("quiz_v2");
    expect(r.options.forms).toHaveLength(6);
  });

  it("applies the other filters to the form table", () => {
    const r = funnelReport(forms, { range, filters: { ...NO_FILTERS, device: "desktop" } });
    expect(r.byForm).toEqual([{ form: "website_quiz", opened: 1, reachedPayment: 0, booked: 0, conversion: 0, callsBooked: 0 }]);
    expect(funnelReport(forms, { range, filters: { ...NO_FILTERS, flow: "hub" } }).byForm.map((f) => f.form)).toEqual(["hub_quiz"]);
  });
});

describe("steps per booking form", () => {
  const form = (f: string) => ({ ...NO_FILTERS, form: f });
  const counts = (r: ReturnType<typeof funnelReport>) => r.stages.map((s) => [s.stage, s.sessions]);
  // What snippet 69 sends for the popup opened from the header's Explore Pathways menu.
  const POPUP_TO = (last: string) => {
    const all = ["booking_page_view", "booking_plan_selected", "step:slot", "booking_time_selected", "booking_payment_initiated", "booking_payment_submitted", "booking_completed"];
    return all.slice(0, all.indexOf(last) + 1);
  };
  const popup = (markers: string[], over: Partial<FunnelSession> = {}) =>
    session({ bookingFlow: "website_quiz", clickTherapist: null, therapist: null, markers, ...over });

  it("shows the popup's own steps, plan first, and never a wizard step it doesn't have", () => {
    // As in the board on 13 December: 6 opened, all chose a plan, 1 reached the payment form.
    const visits = [
      popup(POPUP_TO("booking_plan_selected")),
      popup(POPUP_TO("step:slot")),
      popup(POPUP_TO("step:slot")),
      popup([...POPUP_TO("step:slot"), "booking_no_availability"]),
      popup(POPUP_TO("booking_time_selected")),
      popup(POPUP_TO("booking_payment_initiated")),
    ];
    const r = funnelReport(visits, { range, filters: form("website_quiz") });
    expect(r.stepSet).toBe("popup");
    expect(r.stages.map((s) => s.label)).toEqual([
      "Opened the popup", "Chose a plan", "Date & time", "Picked a time", "Payment form", "Pressed Pay", "Booked",
    ]);
    expect(counts(r)).toEqual([["opened", 6], ["plan", 6], ["slot", 5], ["time", 2], ["pay", 1], ["paid", 0], ["booked", 0]]);
    expect(r.biggestDrop).toMatchObject({ label: "Payment form", nextLabel: "Pressed Pay", lost: 1, lostPct: 100 });
    // A time picked has its own step, so it's never a Date & time exit.
    expect(r.slotExits).toEqual({ left: 3, freeCall: 0, pickedTime: 0, noTimes: 1, noPick: 2 });
    expect(r.bookNowApplies).toBe(false);
  });

  it("adds the popup's details step once the tracker sends it", () => {
    const r = funnelReport([
      popup([...POPUP_TO("booking_time_selected"), "step:details"]),
      popup(POPUP_TO("booking_payment_initiated")),
    ], { range, filters: form("website_quiz") });
    expect(counts(r)).toEqual([["opened", 2], ["plan", 2], ["slot", 2], ["time", 2], ["details", 2], ["pay", 1], ["paid", 0], ["booked", 0]]);
  });

  it("leaves popup bundle buyers at Chose a plan, and times the calendar only when the details step ends it", () => {
    const r = funnelReport([
      popup(["booking_page_view", "booking_bundle_handoff"], { stepSeconds: { booking_page_view: 40 } }),
      popup(POPUP_TO("booking_completed"), { stepSeconds: { booking_page_view: 20, "step:slot": 300, booking_payment_submitted: 6 } }),
      popup([...POPUP_TO("booking_time_selected"), "step:details"], { stepSeconds: { "step:slot": 50 } }),
    ], { range, filters: form("website_quiz") });
    expect(r.stages.find((s) => s.stage === "plan")!.sessions).toBe(3);
    expect(r.stages.find((s) => s.stage === "slot")!.sessions).toBe(2);
    expect(r.outcomes.bundleHandoffs).toBe(1);
    const time = (id: string) => r.stages.find((s) => s.stage === id)!.time;
    expect(time("opened")).toEqual({ avgSeconds: 30, medianSeconds: 30, visits: 2 });
    // 300 s runs on to Pressed Pay (no details event), so only the 50 s counts.
    expect(time("slot")).toEqual({ avgSeconds: 50, medianSeconds: 50, visits: 1 });
    expect(time("paid")).toEqual({ avgSeconds: 6, medianSeconds: 6, visits: 1 });
  });

  it("gives the Our Therapists engine its order: plan, date & time, details, review, payment", () => {
    const engine = (markers: string[]) => session({ bookingFlow: "website_therapists", markers });
    const r = funnelReport([
      engine(["booking_page_view", "step:plan", "booking_plan_selected", "step:slot"]),
      engine(["booking_page_view", "step:plan"]),
      engine(["booking_page_view", "step:plan", "step:slot", "step:details", "step:review", "step:pay", "booking_payment_submitted", "booking_completed"]),
    ], { range, filters: form("website_therapists") });
    expect(r.stepSet).toBe("therapists");
    expect(counts(r)).toEqual([["opened", 3], ["plan", 3], ["slot", 2], ["details", 1], ["review", 1], ["pay", 1], ["paid", 1], ["booked", 1]]);
  });

  it("counts a Book Now click for the booking wizard it opens, not the Our Therapists engine", () => {
    // Snippet 69 tags the click website_therapists; the visit goes on in the quiz v2 wizard.
    const clicked = session({ bookingFlow: "website_therapists" });
    expect(sessionForm(clicked)).toBe("quiz_v2");
    expect(sessionForm(session({ bookingFlow: "website_therapists", markers: ["booking_page_view", "step:plan"] }))).toBe("website_therapists");
    const r = funnelReport([clicked, session({ bookingFlow: "website_therapists", markers: ["booking_page_redirect"] })], { range, filters: form("quiz_v2") });
    expect(r.bookNowClicks).toBe(2);
    expect(r.bookNowApplies).toBe(true);
    expect(r.stepSet).toBe("wizard");
  });

  it("lists only the steps the widgets report", () => {
    const steps = (f: string, markers: string[]) => {
      const r = funnelReport([session({ bookingFlow: f, clickTherapist: null, markers })], { range, filters: form(f) });
      return counts(r);
    };
    expect(steps("website_service", ["booking_page_view", "booking_details_submitted", "booking_payment_initiated", "booking_payment_submitted"]))
      .toEqual([["opened", 1], ["details", 1], ["pay", 1], ["booked", 0]]);
    expect(steps("website_insurer", ["booking_page_view", "booking_time_selected"])).toEqual([["opened", 1], ["details", 0], ["pay", 0], ["booked", 0]]);
    expect(steps("website_profile", ["booking_page_view", "booking_payment_initiated", "booking_completed"])).toEqual([["opened", 1], ["pay", 1], ["booked", 1]]);
    expect(steps("website_assessment", ["booking_page_view", "step:details", "booking_payment_initiated", "booking_payment_submitted"]))
      .toEqual([["opened", 1], ["pay", 1], ["paid", 1], ["booked", 0]]);
    expect(steps("website_free_call", ["booking_free_call_booked"])).toEqual([]);
  });

  it("shows only the shared steps for forms with different steps, and a form's own when all visits used it", () => {
    const mixed = [
      session(), // wizard, booked
      popup(POPUP_TO("booking_payment_initiated")),
      popup(POPUP_TO("step:slot")),
      session({ bookingFlow: "website_service", clickTherapist: null, markers: ["booking_page_view", "booking_completed"] }),
      session({ bookingFlow: "website_free_call", clickTherapist: null, markers: ["booking_free_call_booked"] }),
    ];
    const r = funnelReport(mixed, { range, filters: NO_FILTERS });
    expect(r.stepSet).toBe("shared");
    expect(r.stages.map((s) => [s.label, s.sessions])).toEqual([["Opened a booking form", 4], ["Reached payment", 3], ["Booked", 2]]);
    expect(r.stages.every((s) => s.time === null)).toBe(true);
    expect(r.slotExits.left).toBe(0);
    expect(r.bookNowApplies).toBe(true);

    // Only popup visits (and a free call, which opens no form): the popup's steps.
    expect(funnelReport([mixed[1], mixed[2], mixed[4]], { range, filters: NO_FILTERS }).stepSet).toBe("popup");
    // Website wizard and hub wizard share their steps.
    const hub = session({ flow: "hub", bookingFlow: "hub_quiz", clickTherapist: null, markers: WEBSITE_TO("step:slot") });
    expect(funnelReport([mixed[0], hub], { range, filters: NO_FILTERS }).stepSet).toBe("wizard");
    expect(funnelReport([hub], { range, filters: { ...NO_FILTERS, flow: "hub" } }).bookNowApplies).toBe(false);
  });
});

describe("params", () => {
  it("reads and checks the query string", () => {
    expect(parseFunnelParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&flow=website&path=matching&therapist=Lisa%20Kelly")))
      .toEqual({ range, filters: { flow: "website", form: null, device: null, path: "matching", service: null, therapist: "Lisa Kelly" } });
    expect(parseFunnelParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&form=Website_Quiz")))
      .toMatchObject({ filters: { form: "website_quiz" } });
    expect(parseFunnelParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&form=drop%20table"))).toMatch(/form/);
    expect(parseFunnelParams(new URLSearchParams("from=2026-11-30&to=2026-11-01"))).toMatch(/from first/);
    expect(parseFunnelParams(new URLSearchParams("from=2025-01-01&to=2026-11-30"))).toMatch(/one year/);
    expect(parseFunnelParams(new URLSearchParams("from=2026-11-01&to=2026-11-30&flow=app"))).toMatch(/flow/);
  });

  it("widens the SQL bounds around the Dublin dates", () => {
    expect(queryBounds(range)).toEqual({ from: "2026-10-31T00:00:00Z", to: "2026-12-02T00:00:00Z" });
  });
});
