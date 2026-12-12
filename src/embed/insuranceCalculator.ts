// The fettle.ie insurance calculator, built to /embed/insurance-calculator.js
// on my.fettle.ie (see vite.config.ts) and placed on a page with:
//
//   <fettle-insurance-calculator insurer="laya"></fettle-insurance-calculator>
//   <script src="https://my.fettle.ie/embed/insurance-calculator.js" defer></script>
//
// insurer (optional) picks an insurer to start with: laya, vhi or irish-life.
// service (optional) picks individual, couples or youth.
//
// Plans come from the hub's shared list and prices from its bundles, so the
// calculator and members' own insurance details never disagree. It shows an
// estimate only, never a promise: insurers decide each claim. It sends
// nothing anywhere; it only tells the page's dataLayer which buttons were
// used, without the insurer, plan or session type.
import {
  INSURERS,
  PLANS_CHECKED_ON,
  type Cover,
  type Insurer,
  type InsurerId,
  type Plan,
  benefitText,
  coverFor,
  euro,
  insurerById,
} from "../../supabase/functions/_shared/insurance.ts";
import { SESSION_BUNDLES } from "@/lib/sessionBundles";
import { estimateClaims, suggestedSessions } from "@/lib/insuranceEstimate";
import { CALCULATOR_CSS } from "./insuranceCalculatorStyles";

export const SITE_URL = "https://fettle.ie";
export const HUB_URL = "https://my.fettle.ie";
export const TAG_NAME = "fettle-insurance-calculator";

export type Service = "individual" | "couples" | "youth";

const SERVICES: { id: Service; label: string; noun: string }[] = [
  { id: "individual", label: "Individual therapy", noun: "individual therapy" },
  { id: "couples", label: "Couples counselling", noun: "couples counselling" },
  { id: "youth", label: "Youth therapy (11 to 17)", noun: "youth therapy" },
];

/** The value the Our Therapists insurance filter uses for each insurer. */
const DIRECTORY_FILTER: Partial<Record<InsurerId, string>> = { laya: "laya", vhi: "vhi", irish_life: "irish-life" };

/** The plan to start on for each insurer, as in the prototype; otherwise its first plan. */
const DEFAULT_PLAN: Partial<Record<InsurerId, string>> = { laya: "Prime", vhi: "Company Plan Plus Level 1.3", irish_life: "Horizon 4" };

const BODY_NAMES: Record<string, string> = { iacp: "IACP", icp: "ICP", babcp: "BABCP", iabcp: "IABCP" };

const UNLISTED = "__unlisted__";

export interface PriceOption {
  id: string;
  label: string;
  detail: string;
  fee: number;
}

/** Single sessions, then each bundle for the session type, from the hub's bundle list. */
export function priceOptions(service: Service): PriceOption[] {
  const bundles = SESSION_BUNDLES.filter((b) => b.category === service).sort((a, b) => a.sessions - b.sessions);
  const single = bundles[0]?.individualPrice ?? 95;
  return [
    { id: "single", label: "Single sessions", detail: `${euro(single)} each`, fee: single },
    ...bundles.map((b) => {
      const each = Math.round((b.price / b.sessions) * 100) / 100;
      return {
        id: `bundle-${b.sessions}`,
        label: `${b.sessions}-session bundle`,
        detail: `${euro(each)} a session (${euro(b.price)})`,
        fee: b.price / b.sessions,
      };
    }),
  ];
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function joinOr(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/** "Laya refunds sessions with therapists fully accredited with IACP, ICP, BABCP or IABCP, or with chartered psychologists (PSI)." */
export function recognitionText(insurer: Insurer): string | null {
  if (!insurer.recognises) return null;
  const bodies = insurer.recognises.filter((c) => c !== "psi").map((c) => BODY_NAMES[c] ?? c.toUpperCase());
  const psi = insurer.recognises.includes("psi") ? ", or with chartered psychologists (PSI)" : "";
  return `${insurer.short} refunds sessions with therapists fully accredited with ${joinOr(bodies)}${psi}.`;
}

function checkedOnText(): string {
  const [y, m, d] = PLANS_CHECKED_ON.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function track(action: string) {
  const dl = (window as unknown as { dataLayer?: unknown[] }).dataLayer;
  if (Array.isArray(dl)) dl.push({ event: "fettle_insurance_calculator", calculator_action: action });
}

function normaliseInsurer(value: string | null): InsurerId | "" {
  const id = String(value ?? "").toLowerCase().trim().replace(/-/g, "_");
  const insurer = insurerById(id);
  return insurer && insurer.id !== "none" ? insurer.id : "";
}

interface State {
  service: Service;
  insurer: InsurerId | "";
  /** Index into the insurer's plans, UNLISTED, or "" before a choice. */
  plan: string;
  price: string;
  sessions: number;
  /** The person changed the number of sessions themselves. */
  sessionsChosen: boolean;
  started: boolean;
}

export class FettleInsuranceCalculator extends HTMLElement {
  private root: ShadowRoot;
  private state: State = { service: "individual", insurer: "", plan: "", price: "single", sessions: 6, sessionsChosen: false, started: false };

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
  }

  connectedCallback() {
    if (this.root.childElementCount) return;
    const service = SERVICES.find((s) => s.id === this.getAttribute("service"))?.id;
    if (service) this.state.service = service;
    this.state.insurer = normaliseInsurer(this.getAttribute("insurer"));
    this.state.plan = this.defaultPlan();
    this.build();
    this.renderPlans();
    this.renderPrices();
    this.resetSessions();
    this.renderResult();
  }

  // ---- state helpers ------------------------------------------------------

  private insurer(): Insurer | null {
    return this.state.insurer ? insurerById(this.state.insurer) : null;
  }

  private plan(): Plan | null {
    const index = Number(this.state.plan);
    return this.state.plan !== "" && this.state.plan !== UNLISTED ? this.insurer()?.plans[index] ?? null : null;
  }

  private cover(): Cover {
    return coverFor(this.plan(), this.state.service);
  }

  private fee(): number {
    const options = priceOptions(this.state.service);
    return (options.find((o) => o.id === this.state.price) ?? options[0]).fee;
  }

  /** A plan to start on, so a figure shows straight away; "" when the insurer has none. */
  private defaultPlan(): string {
    const insurer = this.insurer();
    if (!insurer || !insurer.plans.length) return "";
    const index = insurer.plans.findIndex((p) => p.name === DEFAULT_PLAN[insurer.id]);
    return String(Math.max(0, index));
  }

  private resetSessions() {
    if (this.state.sessionsChosen) return;
    this.state.sessions = suggestedSessions(this.cover(), this.fee(), this.plan()?.outpatientLimit).sessions;
    this.$<HTMLInputElement>("n").value = String(this.state.sessions);
  }

  private start() {
    if (this.state.started) return;
    this.state.started = true;
    track("started");
  }

  private $<T extends Element = HTMLElement>(id: string): T {
    return this.root.getElementById(id) as unknown as T;
  }

  // ---- building -----------------------------------------------------------

  private build() {
    const insurerOptions = INSURERS.filter((i) => i.id !== "none")
      .map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`)
      .join("");
    this.root.innerHTML = `<style>${CALCULATOR_CSS}</style>
<section class="card" aria-labelledby="title">
  <h2 id="title">What could your health insurance pay back?</h2>
  <p class="lead">Choose your insurer and plan for an estimate of what you could claim back on Fettle sessions.</p>
  <div class="tabs" role="radiogroup" aria-label="Type of session">
    ${SERVICES.map((s) => `<button type="button" class="tab" role="radio" data-service="${s.id}">${esc(s.label)}</button>`).join("")}
  </div>
  <div class="grid">
    <div>
      <label for="ins">Your health insurer</label>
      <select id="ins"><option value="">Choose your insurer</option>${insurerOptions}</select>
    </div>
    <div id="planBox">
      <label for="plan">Your plan</label>
      <select id="plan"></select>
      <p class="hint">It's on your membership card or in your insurer's app.</p>
    </div>
    <fieldset id="priceBox">
      <legend>How you'd pay</legend>
      <div class="opts" id="prices"></div>
    </fieldset>
    <div id="nBox">
      <label for="n">Sessions in a policy year</label>
      <div class="stepper">
        <button type="button" id="less" aria-label="One session fewer">&minus;</button>
        <input id="n" type="number" inputmode="numeric" min="1" max="30" step="1" aria-describedby="nHint">
        <button type="button" id="more" aria-label="One session more">+</button>
      </div>
      <p class="hint" id="nHint"></p>
    </div>
  </div>
  <div class="result" id="result" aria-live="polite"></div>
  <p class="fine" id="fine"></p>
</section>`;

    this.root.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) =>
      tab.addEventListener("click", () => this.setService(tab.dataset.service as Service))
    );
    this.$<HTMLSelectElement>("ins").value = this.state.insurer;
    this.$<HTMLSelectElement>("ins").addEventListener("change", (e) => {
      this.start();
      this.state.insurer = (e.target as HTMLSelectElement).value as InsurerId | "";
      this.state.plan = this.defaultPlan();
      this.state.sessionsChosen = false;
      this.renderPlans();
      this.resetSessions();
      this.renderResult();
    });
    this.$<HTMLSelectElement>("plan").addEventListener("change", (e) => {
      this.start();
      this.state.plan = (e.target as HTMLSelectElement).value;
      this.state.sessionsChosen = false;
      this.resetSessions();
      this.renderResult();
    });
    this.$<HTMLInputElement>("n").addEventListener("input", (e) => {
      const value = Math.round(Number((e.target as HTMLInputElement).value));
      if (!Number.isFinite(value) || value < 1) return;
      this.start();
      this.setSessions(value, false);
    });
    this.$<HTMLInputElement>("n").addEventListener("change", () => this.setSessions(this.state.sessions));
    this.$("less").addEventListener("click", () => {
      this.start();
      this.setSessions(this.state.sessions - 1);
    });
    this.$("more").addEventListener("click", () => {
      this.start();
      this.setSessions(this.state.sessions + 1);
    });
    this.$("result").addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[data-track]");
      if (link) track(link.dataset.track!);
    });
    this.renderTabs();
  }

  private setService(service: Service) {
    if (service === this.state.service) return;
    this.start();
    this.state.service = service;
    this.state.price = "single";
    this.renderTabs();
    this.renderPrices();
    this.resetSessions();
    this.renderResult();
  }

  private setSessions(value: number, writeBack = true) {
    this.state.sessions = Math.max(1, Math.min(30, value));
    this.state.sessionsChosen = true;
    if (writeBack) this.$<HTMLInputElement>("n").value = String(this.state.sessions);
    this.renderResult();
  }

  // ---- rendering ----------------------------------------------------------

  private renderTabs() {
    this.root.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
      const on = tab.dataset.service === this.state.service;
      tab.setAttribute("aria-checked", String(on));
      tab.tabIndex = on ? 0 : -1;
    });
  }

  private renderPlans() {
    const insurer = this.insurer();
    const select = this.$<HTMLSelectElement>("plan");
    const hasPlans = !!insurer && insurer.plans.length > 0;
    this.$("planBox").hidden = !hasPlans;
    select.innerHTML = hasPlans
      ? insurer!.plans.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join("") +
        `<option value="${UNLISTED}">My plan isn't listed</option>`
      : "";
    select.value = this.state.plan;
  }

  private renderPrices() {
    const box = this.$("prices");
    box.innerHTML = priceOptions(this.state.service)
      .map(
        (o) => `<label class="opt${o.id === this.state.price ? " on" : ""}">
  <input type="radio" name="price" value="${esc(o.id)}"${o.id === this.state.price ? " checked" : ""}>
  <span>${esc(o.label)}<small>${esc(o.detail)}</small></span>
</label>`
      )
      .join("");
    box.querySelectorAll<HTMLInputElement>("input").forEach((input) =>
      input.addEventListener("change", () => {
        this.start();
        this.state.price = input.value;
        box.querySelectorAll(".opt").forEach((opt) => opt.classList.toggle("on", opt.contains(input)));
        this.resetSessions();
        this.renderResult();
      })
    );
  }

  private renderResult() {
    const insurer = this.insurer();
    const plan = this.plan();
    const cover = this.cover();
    const service = SERVICES.find((s) => s.id === this.state.service)!;
    const fee = this.fee();
    const showSessions = !!cover;
    this.$("nBox").hidden = !showSessions;
    this.$("priceBox").hidden = !insurer;

    const result = this.$("result");
    const fine = this.$("fine");
    fine.innerHTML = `These are estimates from each insurer's published benefits, last checked ${esc(checkedOnText())}. Your insurer decides each claim, and what you get back depends on your policy year, your excess and what you've already claimed.${
      plan ? ` Source: <a href="${esc(plan.source)}" target="_blank" rel="noopener">${esc(plan.sourceNote)}</a>.` : ""
    }`;

    if (!insurer) {
      result.innerHTML = `<p class="sub">Choose your insurer to see an estimate.</p>`;
      return;
    }

    const ctas = this.ctas(insurer, plan);

    if (!insurer.plans.length) {
      result.innerHTML = `<p class="big">Let's check your cover together</p>
<p class="sub">${
        insurer.id === "other" ? "We don't hold your insurer's plan details." : `We don't hold ${esc(insurer.name)}'s plan details yet.`
      } On a free Care Call we'll go through what your plan pays towards therapy.</p>${ctas}`;
      return;
    }
    if (this.state.plan === UNLISTED) {
      result.innerHTML = `<p class="big">Let's check your plan together</p>
<p class="sub">Your table of benefits lists therapy under counselling or psychotherapy. On a free Care Call we'll go through what your plan pays back.</p>${ctas}`;
      return;
    }
    if (!plan) {
      result.innerHTML = `<p class="sub">Choose your plan to see an estimate.</p>`;
      return;
    }
    if (cover === false) {
      result.innerHTML = `<p class="big">${esc(insurer.short)} ${esc(plan.name)} doesn't list cover for ${esc(service.noun)}</p>
<p class="sub">Sessions would be ${esc(euro(fee))} each. If you think your plan does cover it, book a free Care Call and we'll check with you.</p>${ctas}`;
      return;
    }
    if (cover === null) {
      const youthNote =
        this.state.service === "youth" && insurer.id === "irish_life"
          ? "Irish Life covers counselling for young people through its Children Extra add-on, which isn't in our data. Check your table of cover."
          : `We don't have ${esc(insurer.short)}'s cover for ${esc(service.noun)} on this plan. Check your table of benefits.`;
      result.innerHTML = `<p class="big">We can't estimate this one</p><p class="sub">${youthNote}</p>${ctas}`;
      return;
    }

    const e = estimateClaims(cover, fee, this.state.sessions, { excess: plan.excess, outpatientLimit: plan.outpatientLimit });
    const suggestion = suggestedSessions(cover, fee, plan.outpatientLimit);
    this.$("nHint").textContent =
      suggestion.reason === "visits"
        ? `${plan.name} covers ${plural(cover.visits ?? 0, "session")} a year.`
        : suggestion.reason === "limit"
          ? `${plan.name}'s yearly limit runs out after about ${plural(suggestion.sessions, "session")}.`
          : `${plan.name} lists no session limit, so we start at 12.`;

    const notes: string[] = [];
    if (e.uncovered) notes.push(`${plan.name} covers ${plural(cover.visits ?? 0, "session")} a year, so ${e.uncovered} of these ${e.sessions} get no refund.`);
    if (e.excessUsed) notes.push(`The first ${euro(e.excessUsed)} goes to the plan's yearly out-patient excess.`);
    if (e.limitedBy !== null) notes.push(`The plan's yearly limit of ${euro(e.limitedBy)} caps the refund.`);
    if (this.state.service === "couples")
      notes.push("There's no separate couples benefit: the partner on the policy claims each session under their counselling and psychotherapy benefit.");
    if (insurer.id === "vhi")
      notes.push(`Vhi only refunds online sessions if your plan's table of benefits includes them, so check with Vhi on ${insurer.phone} before you rely on this.`);
    const recognition = recognitionText(insurer);
    if (recognition) notes.push(recognition);
    notes.push(`After each session, ask our care team for a receipt to send to ${insurer.short}.`);

    result.innerHTML = `<p class="big">About <strong>${esc(euro(e.total))}</strong> back from ${esc(insurer.short)}</p>
<p class="sub">over ${esc(plural(e.sessions, "session"))} in a policy year, if your claims are paid. That's about ${esc(euro(e.netPerSession))} a session after claiming.</p>
<dl class="rows">
  <dt>${esc(plural(e.sessions, "session"))} at ${esc(euro(Math.round(fee * 100) / 100))}</dt><dd>${esc(euro(e.paid))}</dd>
  <dt>Back from ${esc(insurer.short)}</dt><dd>${e.total ? "&minus;" : ""}${esc(euro(e.total))}</dd>
  <dt class="tot">You pay after claiming</dt><dd class="tot">${esc(euro(e.net))}</dd>
</dl>
<p class="cover">${esc(plan.name)} pays ${esc(benefitText(cover))}.</p>
<ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>${ctas}`;
  }

  private ctas(insurer: Insurer, plan: Plan | null): string {
    const filter = DIRECTORY_FILTER[insurer.id];
    const therapists = filter
      ? `<a class="btn" data-track="see_therapists" href="${SITE_URL}/our-therapists/?insurance=${filter}">See therapists ${esc(insurer.short)} recognises</a>`
      : `<a class="btn" data-track="see_therapists" href="${SITE_URL}/our-therapists/">Find a therapist</a>`;
    const params = new URLSearchParams({ insurer: insurer.id });
    if (plan) params.set("plan", plan.name);
    return `<div class="ctas">
  ${therapists}
  <a class="lnk" data-track="care_call" href="${SITE_URL}/free-consultation/">Not sure of your cover? Book a free Care Call</a>
  <a class="lnk" data-track="save_to_account" href="${HUB_URL}/profile?${esc(params.toString())}">Already with Fettle? Save your plan to your account</a>
</div>`;
  }
}

export function defineInsuranceCalculator() {
  if (typeof customElements !== "undefined" && !customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, FettleInsuranceCalculator);
  }
}
