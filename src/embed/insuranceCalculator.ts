// The fettle.ie insurance calculator, built to /embed/insurance-calculator.js
// on my.fettle.ie (see vite.config.ts) and placed on a page with:
//
//   <fettle-insurance-calculator insurer="laya"></fettle-insurance-calculator>
//   <script src="https://my.fettle.ie/embed/insurance-calculator.js" defer></script>
//
// insurer (optional) picks an insurer to start with: laya, vhi or irish-life.
// service (optional) picks individual, couples or youth.
// layout="compact" (optional, with an insurer we hold plans for) shows the
//   short card for an insurer's own page: plan, cost a session after claiming
//   and a button to the page's booking calendar.
// book-href (optional, compact only) is where that button goes, e.g.
//   "#book-therapy"; without it the button opens the therapist directory.
//
// Layout "A, answer first" (Dec 2026): the answer is what a session costs after
// claiming, with the insurer's share beside it; the price options sit under it
// and the workings fold away. Plans come from the hub's shared list and prices
// from its bundles, so the calculator and members' own insurance details never
// disagree. It shows an estimate only, never a promise: insurers decide each
// claim. It sends nothing anywhere; it only tells the page's dataLayer which
// buttons were used, without the insurer, plan or session type.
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
  refundPerSession,
} from "../../supabase/functions/_shared/insurance.ts";
import { SESSION_BUNDLES } from "@/lib/sessionBundles";
import { estimateClaims, suggestedSessions } from "@/lib/insuranceEstimate";
import { CALCULATOR_CSS } from "./insuranceCalculatorStyles";

export const SITE_URL = "https://fettle.ie";
export const HUB_URL = "https://my.fettle.ie";
export const TAG_NAME = "fettle-insurance-calculator";

export type Service = "individual" | "couples" | "youth";

const SERVICES: { id: Service; label: string; noun: string }[] = [
  { id: "individual", label: "Individual", noun: "individual therapy" },
  { id: "couples", label: "Couples", noun: "couples counselling" },
  { id: "youth", label: "Youth 11 to 17", noun: "youth therapy" },
];

/** The value the Our Therapists insurance filter uses for each insurer. */
const DIRECTORY_FILTER: Partial<Record<InsurerId, string>> = { laya: "laya", vhi: "vhi", irish_life: "irish-life" };

/** The plan to start on for each insurer, as in the prototype; otherwise its first plan. */
const DEFAULT_PLAN: Partial<Record<InsurerId, string>> = { laya: "Prime", vhi: "Company Plan Plus Level 1.3", irish_life: "Horizon 4" };

const BODY_NAMES: Record<string, string> = { iacp: "IACP", icp: "ICP", babcp: "BABCP", iabcp: "IABCP" };

const UNLISTED = "__unlisted__";

/** One tile for each insurer we hold plans for, then one for everyone else. */
const INSURER_TILES: { id: InsurerId; label: string }[] = [
  ...INSURERS.filter((i) => i.plans.length > 0).map((i) => ({ id: i.id, label: i.short })),
  { id: "other", label: "Another insurer" },
];

/** "Level Health, Garda Medical Aid, POMAS": insurers we know of but hold no plans for. */
const OTHER_INSURER_NAMES = INSURERS.filter((i) => !i.plans.length && i.id !== "other" && i.id !== "none")
  .map((i) => i.name)
  .join(", ");

export interface PriceOption {
  id: string;
  label: string;
  detail: string;
  /** Price per session, to the cent. */
  each: number;
  fee: number;
}

/** Single sessions, then each bundle for the session type, from the hub's bundle list. */
export function priceOptions(service: Service): PriceOption[] {
  const bundles = SESSION_BUNDLES.filter((b) => b.category === service).sort((a, b) => a.sessions - b.sessions);
  const single = bundles[0]?.individualPrice ?? 95;
  return [
    { id: "single", label: "Single sessions", detail: `${euro(single)} each`, each: single, fee: single },
    ...bundles.map((b) => {
      const each = Math.round((b.price / b.sessions) * 100) / 100;
      return {
        id: `bundle-${b.sessions}`,
        label: `${b.sessions}-session bundle`,
        detail: `${euro(each)} a session (${euro(b.price)})`,
        each,
        fee: b.price / b.sessions,
      };
    }),
  ];
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const cents = (n: number) => Math.round(n * 100) / 100;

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
  workingsSeen: boolean;
}

export class FettleInsuranceCalculator extends HTMLElement {
  private root: ShadowRoot;
  /** The short card for an insurer's own page (layout="compact"). */
  private compact = false;
  private state: State = {
    service: "individual",
    insurer: "",
    plan: "",
    price: "single",
    sessions: 6,
    sessionsChosen: false,
    started: false,
    workingsSeen: false,
  };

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
    this.compact = this.getAttribute("layout") === "compact" && !!this.insurer()?.plans.length;
    if (this.compact) {
      this.buildCompact();
      this.renderPlans();
      this.resetSessions();
      this.renderResult();
      return;
    }
    this.build();
    this.renderInsurers();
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

  private price(): PriceOption {
    const options = priceOptions(this.state.service);
    return options.find((o) => o.id === this.state.price) ?? options[0];
  }

  private fee(): number {
    return this.price().fee;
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
    const n = this.root.getElementById("n") as HTMLInputElement | null;
    if (n) n.value = String(this.state.sessions);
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
    const services = SERVICES.map(
      (s) => `<label class="seg-opt"><input class="sr" type="radio" name="service" value="${s.id}"><span>${esc(s.label)}</span></label>`
    ).join("");
    const tiles = INSURER_TILES.map(
      (t) => `<label class="tile"><input class="sr" type="radio" name="insurer" value="${esc(t.id)}"><span>${esc(t.label)}</span></label>`
    ).join("");
    this.root.innerHTML = `<style>${CALCULATOR_CSS}</style>
<section class="card" aria-labelledby="title">
  <h2 id="title">What does a session cost once you've claimed?</h2>
  <div class="layout">
    <div class="inputs">
      <fieldset>
        <legend class="sr-text">Type of session</legend>
        <div class="seg" id="services">${services}</div>
      </fieldset>
      <fieldset>
        <legend>Your health insurer</legend>
        <div class="tiles" id="insurers">${tiles}</div>
      </fieldset>
      <div id="planBox">
        <label for="plan" id="planLabel">Your plan</label>
        <select id="plan"></select>
        <p class="hint" id="planHint"></p>
      </div>
    </div>
    <div class="result" id="result">
      <div id="status" aria-live="polite"></div>
      <div id="estimate">
        <fieldset id="priceBox">
          <legend>Available options</legend>
          <div class="opts" id="prices"></div>
        </fieldset>
        <button type="button" class="more" id="more" aria-expanded="false" aria-controls="workings">How we worked this out<span aria-hidden="true" id="moreIcon">+</span></button>
        <div id="workings" hidden>
          <dl class="rows" id="rows"></dl>
          <div class="nrow" id="nBox">
            <label for="n">Sessions in a policy year</label>
            <div class="stepper">
              <button type="button" id="less" aria-label="One session fewer">&minus;</button>
              <input id="n" type="number" inputmode="numeric" min="1" max="30" step="1" aria-describedby="nHint">
              <button type="button" id="more1" aria-label="One session more">+</button>
            </div>
          </div>
          <p class="hint" id="nHint"></p>
          <p id="cover"></p>
          <ul class="notes" id="notes"></ul>
        </div>
      </div>
      <div class="ctas" id="ctas"></div>
    </div>
  </div>
  <p class="fine" id="fine"></p>
</section>`;

    this.root.querySelectorAll<HTMLInputElement>('input[name="service"]').forEach((input) =>
      input.addEventListener("change", () => this.setService(input.value as Service))
    );
    this.root.querySelectorAll<HTMLInputElement>('input[name="insurer"]').forEach((input) =>
      input.addEventListener("change", () => {
        this.start();
        this.state.insurer = input.value as InsurerId;
        this.state.plan = this.defaultPlan();
        this.state.sessionsChosen = false;
        this.renderInsurers();
        this.renderPlans();
        this.resetSessions();
        this.renderResult();
      })
    );
    this.$<HTMLSelectElement>("plan").addEventListener("change", (e) => {
      this.start();
      this.state.plan = (e.target as HTMLSelectElement).value;
      this.state.sessionsChosen = false;
      this.resetSessions();
      this.renderResult();
    });
    this.$("more").addEventListener("click", () => {
      const workings = this.$("workings");
      workings.hidden = !workings.hidden;
      this.$("more").setAttribute("aria-expanded", String(!workings.hidden));
      this.$("moreIcon").textContent = workings.hidden ? "+" : "−";
      if (!workings.hidden && !this.state.workingsSeen) {
        this.state.workingsSeen = true;
        track("workings_opened");
      }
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
    this.$("more1").addEventListener("click", () => {
      this.start();
      this.setSessions(this.state.sessions + 1);
    });
    this.$("result").addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[data-track]");
      if (link) track(link.dataset.track!);
    });
    this.renderServices();
  }

  private setService(service: Service) {
    if (service === this.state.service) return;
    this.start();
    this.state.service = service;
    this.state.price = "single";
    this.renderServices();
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

  /** Checks the radio for `value` in a group and marks its label. */
  private markGroup(name: string, value: string) {
    this.root.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((input) => {
      input.checked = input.value === value;
      input.closest("label")!.classList.toggle("on", input.checked);
    });
  }

  private renderServices() {
    this.markGroup("service", this.state.service);
  }

  private renderInsurers() {
    const insurer = this.insurer();
    // Insurers we hold no plans for (from the insurer attribute) show under "Another insurer".
    this.markGroup("insurer", insurer && !insurer.plans.length ? "other" : this.state.insurer);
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
    this.$("planLabel").textContent = hasPlans ? `Your ${insurer!.short} plan` : "Your plan";
    const hint = this.root.getElementById("planHint");
    if (hint) hint.textContent = hasPlans ? `It's on your membership card or in the ${insurer!.short} app.` : "";
  }

  private renderPrices() {
    const box = this.$("prices");
    box.innerHTML = priceOptions(this.state.service)
      .map(
        (o) => `<label class="opt${o.id === this.state.price ? " on" : ""}">
  <input type="radio" name="price" value="${esc(o.id)}"${o.id === this.state.price ? " checked" : ""}>
  <span class="name">${esc(o.label)}</span>
  <span class="price"><strong>${esc(euro(o.each))}</strong><span>/session</span></span>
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
    if (this.compact) return this.renderCompactResult();
    const insurer = this.insurer();
    const plan = this.plan();
    const cover = this.cover();
    const service = SERVICES.find((s) => s.id === this.state.service)!;
    const fee = this.fee();
    const status = this.$("status");
    const ctas = this.$("ctas");
    this.$("estimate").hidden = true;

    this.$("fine").innerHTML = `These are estimates from each insurer's published benefits, last checked ${esc(checkedOnText())}. Your insurer decides each claim, and what you get back depends on your policy year, your excess and what you've already claimed.${
      plan ? ` Source: <a href="${esc(plan.source)}" target="_blank" rel="noopener">${esc(plan.sourceNote)}</a>.` : ""
    }`;

    if (!insurer) {
      status.innerHTML = `<p class="sub">Choose your insurer to see an estimate.</p>`;
      ctas.innerHTML = "";
      return;
    }

    const message = (title: string, text: string) => {
      status.innerHTML = `<p class="big">${title}</p><p class="sub">${text}</p>`;
      ctas.innerHTML = this.ctas(insurer, plan, false);
    };

    if (!insurer.plans.length) {
      return message(
        "Let's check your cover together",
        `${
          insurer.id === "other"
            ? `We don't hold plan details for ${esc(OTHER_INSURER_NAMES)} or other insurers yet.`
            : `We don't hold ${esc(insurer.name)}'s plan details yet.`
        } On a free Care Call we'll go through what your plan pays towards therapy.`
      );
    }
    if (this.state.plan === UNLISTED) {
      return message(
        "Let's check your plan together",
        "Your table of benefits lists therapy under counselling or psychotherapy. On a free Care Call we'll go through what your plan pays back."
      );
    }
    if (!plan) {
      status.innerHTML = `<p class="sub">Choose your plan to see an estimate.</p>`;
      ctas.innerHTML = "";
      return;
    }
    if (cover === false) {
      return message(
        `${esc(insurer.short)} ${esc(plan.name)} doesn't list cover for ${esc(service.noun)}`,
        `Sessions would be ${esc(euro(cents(fee)))} each. If you think your plan does cover it, book a free Care Call and we'll check with you.`
      );
    }
    if (cover === null) {
      return message(
        "We can't estimate this one",
        this.state.service === "youth" && insurer.id === "irish_life"
          ? "Irish Life covers counselling for young people through its Children Extra add-on, which isn't in our data. Check your table of cover."
          : `We don't have ${esc(insurer.short)}'s cover for ${esc(service.noun)} on this plan. Check your table of benefits.`
      );
    }

    const e = estimateClaims(cover, fee, this.state.sessions, { excess: plan.excess, outpatientLimit: plan.outpatientLimit });
    const suggestion = suggestedSessions(cover, fee, plan.outpatientLimit);
    const refund = refundPerSession(cover, fee);
    const net = cents(fee - refund);

    const extra: string[] = [];
    if (e.excessUsed) extra.push(`The first ${euro(e.excessUsed)} goes to the plan's yearly excess.`);
    if (e.limitedBy !== null) extra.push(`The plan's yearly limit of ${euro(e.limitedBy)} caps the refund.`);
    const vhi =
      insurer.id === "vhi"
        ? `<p class="callout">Vhi only refunds online sessions if your plan's table of benefits includes them, so check with Vhi on ${esc(insurer.phone)} before you rely on this.</p>`
        : "";

    status.innerHTML = `<p class="eyebrow">With ${esc(insurer.short)} ${esc(plan.name)}, a ${esc(euro(cents(fee)))} session costs you about</p>
<p class="net">${esc(euro(net))}</p>
<p class="after">after claiming</p>
<div class="bar" aria-hidden="true"><span></span></div>
<p class="split"><span class="pays">${esc(insurer.short)} pays ${esc(euro(refund))}</span><span>You pay ${esc(euro(net))}</span></p>
<p class="total">About <strong>${esc(euro(e.total))} back</strong> over ${esc(plural(e.sessions, "session"))} in a policy year, if your claims are paid.${
      extra.length ? ` ${esc(extra.join(" "))}` : ""
    }</p>${vhi}`;
    status.querySelector<HTMLElement>(".bar span")!.style.width = `${fee > 0 ? Math.round((refund / fee) * 100) : 0}%`;

    this.$("estimate").hidden = false;
    this.$("rows").innerHTML = `<dt>${esc(plural(e.sessions, "session"))} at ${esc(euro(cents(fee)))}</dt><dd>${esc(euro(e.paid))}</dd>
<dt>Back from ${esc(insurer.short)}</dt><dd>${e.total ? "&minus;" : ""}${esc(euro(e.total))}</dd>
<dt class="tot">You pay after claiming</dt><dd class="tot">${esc(euro(e.net))}</dd>`;
    this.$("nHint").textContent =
      suggestion.reason === "visits"
        ? `${plan.name} covers ${plural(cover.visits ?? 0, "session")} a year.`
        : suggestion.reason === "limit"
          ? `${plan.name}'s yearly limit runs out after about ${plural(suggestion.sessions, "session")}.`
          : `${plan.name} lists no session limit, so we start at 12.`;
    this.$("cover").textContent = `${plan.name} pays ${benefitText(cover)}.`;

    const notes: string[] = [];
    if (e.uncovered) notes.push(`${plan.name} covers ${plural(cover.visits ?? 0, "session")} a year, so ${e.uncovered} of these ${e.sessions} get no refund.`);
    if (this.state.service === "couples")
      notes.push("There's no separate couples benefit: the partner on the policy claims each session under their counselling and psychotherapy benefit.");
    const recognition = recognitionText(insurer);
    if (recognition) notes.push(recognition);
    notes.push(`After each session, ask our care team for a receipt to send to ${insurer.short}.`);
    this.$("notes").innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join("");

    ctas.innerHTML = this.ctas(insurer, plan, true);
  }

  // ---- compact card (layout="compact") -----------------------------------

  private buildCompact() {
    const insurer = this.insurer()!;
    // "an Irish Life plan", "a Laya plan", "a Vhi plan" (said "vee").
    const article = /^[aeiou]/i.test(insurer.short) ? "an" : "a";
    const services = SERVICES.map(
      (s) => `<label class="chip"><input class="sr" type="radio" name="service" value="${s.id}"><span>${esc(s.label)}</span></label>`
    ).join("");
    this.root.innerHTML = `<style>${CALCULATOR_CSS}</style>
<section class="card compact" aria-labelledby="title">
  <div>
    <h2 id="title">On ${article} ${esc(insurer.short)} plan?</h2>
    <p class="lede">Pick yours to see what a session costs after claiming.</p>
  </div>
  <fieldset>
    <legend class="sr-text">Type of session</legend>
    <div class="chips" id="services">${services}</div>
  </fieldset>
  <div id="planBox">
    <label for="plan" id="planLabel">Your plan</label>
    <select id="plan"></select>
  </div>
  <div class="answer" id="result">
    <div id="status" aria-live="polite"></div>
    <div id="estimate">
      <button type="button" class="toggle" id="more" aria-expanded="false" aria-controls="workings">Show the breakdown</button>
      <div id="workings" hidden>
        <dl class="rows" id="rows"></dl>
        <ul class="notes" id="notes"></ul>
      </div>
    </div>
  </div>
  <div class="ctas" id="ctas"></div>
  <p class="fine" id="fine"></p>
</section>`;

    this.root.querySelectorAll<HTMLInputElement>('input[name="service"]').forEach((input) =>
      input.addEventListener("change", () => {
        if (input.value === this.state.service) return;
        this.start();
        this.state.service = input.value as Service;
        this.renderServices();
        this.resetSessions();
        this.renderResult();
      })
    );
    this.$<HTMLSelectElement>("plan").addEventListener("change", (e) => {
      this.start();
      this.state.plan = (e.target as HTMLSelectElement).value;
      this.resetSessions();
      this.renderResult();
    });
    this.$("more").addEventListener("click", () => {
      const workings = this.$("workings");
      workings.hidden = !workings.hidden;
      this.$("more").setAttribute("aria-expanded", String(!workings.hidden));
      this.$("more").textContent = workings.hidden ? "Show the breakdown" : "Hide the breakdown";
      if (!workings.hidden && !this.state.workingsSeen) {
        this.state.workingsSeen = true;
        track("workings_opened");
      }
    });
    this.$("ctas").addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[data-track]");
      if (link) track(link.dataset.track!);
    });
    this.renderServices();
  }

  private renderCompactResult() {
    const insurer = this.insurer()!;
    const plan = this.plan();
    const cover = this.cover();
    const service = SERVICES.find((s) => s.id === this.state.service)!;
    const fee = this.fee();
    const status = this.$("status");
    this.$("estimate").hidden = true;

    const bookHref = this.getAttribute("book-href");
    const directory = DIRECTORY_FILTER[insurer.id];
    const href = bookHref || `${SITE_URL}/our-therapists/${directory ? `?insurance=${directory}` : ""}`;
    this.$("ctas").innerHTML = `<a class="btn" data-track="${bookHref ? "book_here" : "see_therapists"}" href="${esc(href)}">Book with a therapist ${esc(insurer.short)} recognises</a>
<a class="lnk" data-track="care_call" href="${SITE_URL}/free-consultation/">Not sure of your plan? Book a free Care Call</a>`;
    this.$("fine").textContent = `An estimate from ${insurer.short}'s published benefits, last checked ${checkedOnText()}. ${insurer.short} decides each claim.`;

    const message = (title: string, text: string) => {
      status.innerHTML = `<p class="msg-title">${title}</p><p class="msg">${text}</p>`;
    };
    if (!plan) {
      return message("Let's check your plan together", "On a free Care Call we'll go through what your plan pays back for therapy.");
    }
    if (cover === false) {
      return message(
        `${esc(insurer.short)} ${esc(plan.name)} doesn't list cover for ${esc(service.noun)}`,
        `Sessions are ${esc(euro(cents(fee)))} each. Think your plan covers it? We'll check with you on a free Care Call.`
      );
    }
    if (cover === null) {
      return message(
        "We can't estimate this one",
        this.state.service === "youth" && insurer.id === "irish_life"
          ? "Irish Life covers counselling for young people through its Children Extra add-on, which isn't in our data. Check your table of cover."
          : `We don't have ${esc(insurer.short)}'s cover for ${esc(service.noun)} on this plan. Check your table of benefits.`
      );
    }

    const e = estimateClaims(cover, fee, this.state.sessions, { excess: plan.excess, outpatientLimit: plan.outpatientLimit });
    const refund = refundPerSession(cover, fee);
    const refundText = cover.kind === "fixed" ? `up to ${euro(refund)}` : euro(refund);
    const visits = cover.visits ? `, for up to ${plural(cover.visits, "session")} a year` : "";
    const vhi =
      insurer.id === "vhi"
        ? `<p class="callout">Vhi only refunds online sessions if your plan's table of benefits includes them, so check with Vhi on ${esc(insurer.phone)} before you rely on this.</p>`
        : "";
    status.innerHTML = `<p class="headline"><span class="net">${esc(euro(cents(fee - refund)))}</span><span class="per">a session after claiming</span></p>
<p class="pays">${esc(insurer.short)} pays back ${esc(refundText)} of each ${esc(euro(cents(fee)))} session${esc(visits)}.</p>${vhi}`;

    this.$("estimate").hidden = false;
    this.$("rows").innerHTML = `<dt>${esc(plural(e.sessions, "session"))} at ${esc(euro(cents(fee)))}</dt><dd>${esc(euro(e.paid))}</dd>
<dt>Back from ${esc(insurer.short)}</dt><dd>${e.total ? "&minus;" : ""}${esc(euro(e.total))}</dd>
<dt class="tot">You pay in a year</dt><dd class="tot">${esc(euro(e.net))}</dd>`;
    const notes: string[] = [];
    if (e.excessUsed) notes.push(`The first ${euro(e.excessUsed)} of refunds goes to the plan's yearly excess.`);
    if (e.limitedBy !== null) notes.push(`The plan's yearly limit of ${euro(e.limitedBy)} caps the refund.`);
    if (this.state.service === "couples")
      notes.push("There's no separate couples benefit: the partner on the policy claims each session under their counselling and psychotherapy benefit.");
    const recognition = recognitionText(insurer);
    if (recognition) notes.push(recognition);
    notes.push(`After each session, ask our care team for a receipt to send to ${insurer.short}.`);
    this.$("notes").innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join("");
  }

  /** With an estimate the main button finds a therapist; otherwise it books a Care Call. */
  private ctas(insurer: Insurer, plan: Plan | null, estimate: boolean): string {
    const filter = DIRECTORY_FILTER[insurer.id];
    const therapistsHref = `${SITE_URL}/our-therapists/${filter ? `?insurance=${filter}` : ""}`;
    const therapistsText = filter ? `See therapists ${esc(insurer.short)} recognises` : "Find a therapist";
    const careHref = `${SITE_URL}/free-consultation/`;
    const params = new URLSearchParams({ insurer: insurer.id });
    if (plan) params.set("plan", plan.name);
    const save = `<p class="small"><a data-track="save_to_account" href="${HUB_URL}/profile?${esc(params.toString())}">Already with Fettle? Save your plan to your account</a></p>`;
    return estimate
      ? `<a class="btn" data-track="see_therapists" href="${therapistsHref}">${therapistsText}</a>
<a class="lnk" data-track="care_call" href="${careHref}">Not sure of your cover? Book a free Care Call</a>${save}`
      : `<a class="btn" data-track="care_call" href="${careHref}">Book a free Care Call</a>
<a class="lnk" data-track="see_therapists" href="${therapistsHref}">${therapistsText}</a>${save}`;
  }
}

export function defineInsuranceCalculator() {
  if (typeof customElements !== "undefined" && !customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, FettleInsuranceCalculator);
  }
}
