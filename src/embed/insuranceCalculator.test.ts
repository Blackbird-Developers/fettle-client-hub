// @vitest-environment jsdom
import "@/test/setupDom";
import userEvent from "@testing-library/user-event";
import { within } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TAG_NAME, defineInsuranceCalculator, priceOptions, recognitionText } from "./insuranceCalculator";
import { insurerById } from "../../supabase/functions/_shared/insurance.ts";

defineInsuranceCalculator();

function mount(attrs: Record<string, string> = {}) {
  const el = document.createElement(TAG_NAME);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  document.body.appendChild(el);
  const root = el.shadowRoot!;
  return { el, root, ui: within(root as unknown as HTMLElement) };
}

// The result's text, leaving out parts that are hidden (the folded workings still count).
function resultText(root: ShadowRoot) {
  const result = root.getElementById("result")!.cloneNode(true) as HTMLElement;
  result.querySelectorAll("[hidden]:not(#workings)").forEach((el) => el.remove());
  return result.textContent!.replace(/\s+/g, " ").trim();
}
const rows = (root: ShadowRoot) =>
  Array.from(root.querySelectorAll("dl.rows dt")).map((dt) => [dt.textContent!.trim(), dt.nextElementSibling!.textContent!.trim()]);
const links = (root: ShadowRoot) =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>("#result a")).map((a) => [a.textContent!.trim(), a.getAttribute("href")]);

let pushed: unknown[];
beforeEach(() => {
  pushed = [];
  (window as unknown as { dataLayer: unknown[] }).dataLayer = pushed;
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("priceOptions", () => {
  it("lists single sessions and each bundle at today's hub prices", () => {
    expect(priceOptions("individual").map((o) => [o.label, o.detail])).toEqual([
      ["Single sessions", "€95 each"],
      ["3-session bundle", "€90.50 a session (€271.50)"],
      ["6-session bundle", "€88 a session (€528)"],
      ["9-session bundle", "€85 a session (€765)"],
    ]);
    expect(priceOptions("individual").map((o) => o.each)).toEqual([95, 90.5, 88, 85]);
    expect(priceOptions("couples")[0].fee).toBe(135);
    expect(priceOptions("youth").map((o) => o.label)).toEqual(["Single sessions", "3-session bundle", "5-session bundle"]);
  });
});

describe("recognitionText", () => {
  it("names the bodies each insurer recognises", () => {
    expect(recognitionText(insurerById("laya")!)).toBe(
      "Laya refunds sessions with therapists fully accredited with IACP, ICP, BABCP or IABCP, or with chartered psychologists (PSI)."
    );
    expect(recognitionText(insurerById("irish_life")!)).toBe("Irish Life refunds sessions with therapists fully accredited with IACP or ICP.");
    expect(recognitionText(insurerById("level_health")!)).toBeNull();
  });
});

describe("<fettle-insurance-calculator>", () => {
  it("asks for an insurer first", () => {
    const { root, ui } = mount();
    expect(root.querySelector("h2")!.textContent).toBe("What does a session cost once you've claimed?");
    expect(resultText(root)).toBe("Choose your insurer to see an estimate.");
    expect(root.getElementById("planBox")!.hidden).toBe(true);
    expect(ui.getAllByRole("radio", { checked: true }).map((r) => r.getAttribute("value"))).toEqual(["individual"]);
    expect(
      Array.from(root.querySelectorAll('input[name="insurer"]')).map((r) => r.closest("label")!.textContent!.trim())
    ).toEqual(["Laya", "Vhi", "Irish Life", "Another insurer"]);
  });

  it("estimates Laya Prime from the insurer attribute: €55 a session after claiming", () => {
    const { root, ui } = mount({ insurer: "laya" });
    expect(ui.getByRole("radio", { name: "Laya" })).toBeChecked();
    expect(ui.getByLabelText("Your Laya plan")).toBe(root.getElementById("plan"));
    expect((root.getElementById("plan") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Prime");
    expect((root.getElementById("n") as HTMLInputElement).value).toBe("20");
    // Prime pays €40 of each €95 session.
    expect(root.querySelector(".eyebrow")!.textContent).toBe("With Laya Prime, a €95 session costs you about");
    expect(root.querySelector(".net")!.textContent).toBe("€55");
    expect(root.querySelector(".split")!.textContent).toBe("Laya pays €40You pay €55");
    expect((root.querySelector(".bar span") as HTMLElement).style.width).toBe("42%");
    const text = resultText(root);
    // €800 less the €10 yearly excess on Prime.
    expect(text).toContain(
      "About €790 back over 20 sessions in a policy year, if your claims are paid. The first €10 goes to the plan's yearly excess."
    );
    expect(ui.getByRole("button", { name: /How we worked this out/ })).toHaveAttribute("aria-expanded", "false");
    expect(root.getElementById("workings")!.hidden).toBe(true);
    expect(rows(root)).toEqual([
      ["20 sessions at €95", "€1,900"],
      ["Back from Laya", "−€790"],
      ["You pay after claiming", "€1,110"],
    ]);
    expect(text).toContain("Prime pays up to €40 a session, 20 sessions a year.");
    expect(text).toContain("After each session, ask our care team for a receipt to send to Laya.");
    expect(links(root)).toEqual([
      ["See therapists Laya recognises", "https://fettle.ie/our-therapists/?insurance=laya"],
      ["Not sure of your cover? Book a free Care Call", "https://fettle.ie/free-consultation/"],
      ["Already with Fettle? Save your plan to your account", "https://my.fettle.ie/profile?insurer=laya&plan=Prime"],
    ]);
  });

  it("lists the options with a price a session, and recalculates for a bundle and a different number of sessions", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya" });
    expect(
      Array.from(root.querySelectorAll("#prices .opt")).map((o) => o.textContent!.replace(/\s+/g, " ").trim())
    ).toEqual([
      "Single sessions €95/session",
      "3-session bundle €90.50/session",
      "6-session bundle €88/session",
      "9-session bundle €85/session",
    ]);
    expect(root.querySelector("#priceBox legend")!.textContent).toBe("Available options");
    await user.click(ui.getByLabelText(/6-session bundle/));
    expect(root.querySelector(".net")!.textContent).toBe("€48");
    expect(root.querySelector("#prices .opt.on")!.textContent).toContain("6-session bundle");
    await user.click(ui.getByRole("button", { name: /How we worked this out/ }));
    expect(root.getElementById("workings")!.hidden).toBe(false);
    expect(rows(root)[0]).toEqual(["20 sessions at €88", "€1,760"]);
    // jsdom keeps the workings' old display: none inside a shadow root, so ask for hidden buttons too.
    await user.click(ui.getByRole("button", { name: "One session fewer", hidden: true }));
    expect((root.getElementById("n") as HTMLInputElement).value).toBe("19");
    expect(resultText(root)).toContain("About €750 back over 19 sessions");
    const n = root.getElementById("n") as HTMLInputElement;
    // jsdom can't focus inside a shadow root for user.type, so type the value directly.
    n.value = "24";
    n.dispatchEvent(new Event("input", { bubbles: true }));
    expect(resultText(root)).toContain("Prime covers 20 sessions a year, so 4 of these 24 get no refund.");
  });

  it("switches plans and insurers", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount();
    await user.click(ui.getByRole("radio", { name: "Irish Life" }));
    expect((root.getElementById("plan") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Horizon 4");
    await user.selectOptions(ui.getByLabelText("Your Irish Life plan"), "HealthAction 3");
    await user.selectOptions(ui.getByLabelText("Your Irish Life plan"), "Horizon 4");
    expect(root.querySelector(".net")!.textContent).toBe("€47.50");
    expect(resultText(root)).toContain("Horizon 4 pays 50% of the fee a session, 12 sessions a year, up to €1,000 a year.");
    expect(resultText(root)).toContain("About €570 back over 12 sessions");
    expect(resultText(root)).toContain("Irish Life refunds sessions with therapists fully accredited with IACP or ICP.");
    expect(links(root)[0]).toEqual(["See therapists Irish Life recognises", "https://fettle.ie/our-therapists/?insurance=irish-life"]);
  });

  it("flags Vhi's rule on online sessions", () => {
    const { root } = mount({ insurer: "vhi" });
    expect((root.getElementById("plan") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Company Plan Plus Level 1.3");
    expect(resultText(root)).toContain("Vhi only refunds online sessions if your plan's table of benefits includes them, so check with Vhi on 056 444 4444");
  });

  it("explains couples claims and uses couples prices", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya" });
    await user.click(ui.getByRole("radio", { name: "Couples" }));
    expect(resultText(root)).toContain("a €135 session costs you about");
    expect(root.querySelectorAll("#prices .opt")).toHaveLength(3);
    expect(resultText(root)).toContain("the partner on the policy claims each session under their counselling and psychotherapy benefit");
  });

  it("uses youth cover, and says when it isn't in our data", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya", service: "youth" });
    expect(resultText(root)).toContain("Prime pays up to €50 a session, 8 sessions a year.");
    expect(root.querySelector(".net")!.textContent).toBe("€75");
    await user.click(ui.getByRole("radio", { name: "Irish Life" }));
    expect(resultText(root)).toContain("Irish Life covers counselling for young people through its Children Extra add-on");
  });

  it("says when a plan has no cover", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya" });
    await user.selectOptions(ui.getByLabelText("Your Laya plan"), "Simply Connect Care");
    expect(resultText(root)).toContain("Laya Simply Connect Care doesn't list cover for individual therapy");
    expect(resultText(root)).toContain("Sessions would be €95 each.");
    expect(root.getElementById("estimate")!.hidden).toBe(true);
  });

  it("offers a Care Call for unlisted plans and insurers we don't hold", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "vhi" });
    await user.selectOptions(ui.getByLabelText("Your Vhi plan"), "__unlisted__");
    expect(resultText(root)).toContain("Let's check your plan together");
    expect(links(root)[0]).toEqual(["Book a free Care Call", "https://fettle.ie/free-consultation/"]);
    expect(links(root)[2][1]).toBe("https://my.fettle.ie/profile?insurer=vhi");
    await user.click(ui.getByRole("radio", { name: "Another insurer" }));
    expect(root.getElementById("planBox")!.hidden).toBe(true);
    expect(resultText(root)).toContain("We don't hold plan details for Level Health, Garda Medical Aid, POMAS or other insurers yet.");
    expect(links(root)[1]).toEqual(["Find a therapist", "https://fettle.ie/our-therapists/"]);
  });

  it("shows an insurer from the attribute that we hold no plans for under Another insurer", () => {
    const { root, ui } = mount({ insurer: "level-health" });
    expect(ui.getByRole("radio", { name: "Another insurer" })).toBeChecked();
    expect(resultText(root)).toContain("We don't hold Level Health's plan details yet.");
  });

  it("tells the dataLayer which buttons were used, without insurance details", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount();
    await user.click(ui.getByRole("radio", { name: "Laya" }));
    await user.click(ui.getByRole("button", { name: /How we worked this out/, hidden: true }));
    await user.selectOptions(ui.getByLabelText("Your Laya plan"), "Inspire");
    root.querySelector<HTMLAnchorElement>('a[data-track="care_call"]')!.addEventListener("click", (e) => e.preventDefault());
    await user.click(within(root as unknown as HTMLElement).getByRole("link", { name: /Book a free Care Call/ }));
    expect(pushed).toEqual([
      { event: "fettle_insurance_calculator", calculator_action: "started" },
      { event: "fettle_insurance_calculator", calculator_action: "workings_opened" },
      { event: "fettle_insurance_calculator", calculator_action: "care_call" },
    ]);
    expect(JSON.stringify(pushed)).not.toMatch(/laya|inspire/i);
  });

  it("shows the date the plans were checked and the plan's source", () => {
    const { root } = mount({ insurer: "laya" });
    const fine = root.getElementById("fine")!;
    expect(fine.textContent).toContain("last checked 10 December 2026");
    expect(fine.querySelector("a")!.getAttribute("href")).toBe("https://www.layahealthcare.ie/productsandservices/plan/scheme/prime");
  });
});

describe('<fettle-insurance-calculator layout="compact">', () => {
  const status = (root: ShadowRoot) => root.getElementById("status")!.textContent!.replace(/\s+/g, " ").trim();
  const ctaLinks = (root: ShadowRoot) =>
    Array.from(root.querySelectorAll<HTMLAnchorElement>("#ctas a")).map((a) => [a.textContent!.trim(), a.getAttribute("href")]);

  it("shows the short card for an insurer's page: Laya Prime, €55 a session after claiming", () => {
    const { root, ui } = mount({ insurer: "laya", layout: "compact", "book-href": "#book-therapy" });
    expect(root.querySelector("h2")!.textContent).toBe("On a Laya plan?");
    expect(root.querySelector('input[name="insurer"]')).toBeNull();
    expect(root.querySelector("#prices")).toBeNull();
    expect(ui.getByLabelText("Your Laya plan")).toBe(root.getElementById("plan"));
    expect((root.getElementById("plan") as HTMLSelectElement).selectedOptions[0].textContent).toBe("Prime");
    expect(root.querySelector(".net")!.textContent).toBe("€55");
    expect(status(root)).toBe("€55a session after claiming Laya pays back up to €40 of each €95 session, for up to 20 sessions a year.");
    expect(ctaLinks(root)).toEqual([
      ["Book with a therapist Laya recognises", "#book-therapy"],
      ["Not sure of your plan? Book a free Care Call", "https://fettle.ie/free-consultation/"],
    ]);
    expect(root.getElementById("fine")!.textContent).toBe(
      "An estimate from Laya's published benefits, last checked 10 December 2026. Laya decides each claim."
    );
  });

  it("opens the breakdown and switches session type", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya", layout: "compact" });
    const toggle = ui.getByRole("button", { name: "Show the breakdown" });
    await user.click(toggle);
    expect(toggle).toHaveTextContent("Hide the breakdown");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(rows(root)).toEqual([
      ["20 sessions at €95", "€1,900"],
      ["Back from Laya", "−€790"],
      ["You pay in a year", "€1,110"],
    ]);
    expect(root.getElementById("notes")!.textContent).toContain("The first €10 of refunds goes to the plan's yearly excess.");
    await user.click(ui.getByRole("radio", { name: "Youth 11 to 17" }));
    expect(root.querySelector(".chip.on")!.textContent).toBe("Youth 11 to 17");
    expect(root.querySelector(".net")!.textContent).toBe("€75");
    expect(status(root)).toContain("Laya pays back up to €50 of each €125 session, for up to 8 sessions a year.");
  });

  it("uses percent cover, the Vhi online rule and the directory when there's no book-href", async () => {
    const user = userEvent.setup();
    const ir = mount({ insurer: "irish-life", layout: "compact" });
    expect(ir.root.querySelector("h2")!.textContent).toBe("On an Irish Life plan?");
    expect(status(ir.root)).toBe("€47.50a session after claiming Irish Life pays back €47.50 of each €95 session, for up to 12 sessions a year.");
    expect(ctaLinks(ir.root)[0]).toEqual(["Book with a therapist Irish Life recognises", "https://fettle.ie/our-therapists/?insurance=irish-life"]);
    await user.click(ir.ui.getByRole("radio", { name: "Youth 11 to 17" }));
    expect(status(ir.root)).toContain("We can't estimate this one");
    const vhi = mount({ insurer: "vhi", layout: "compact" });
    expect(vhi.root.querySelector("h2")!.textContent).toBe("On a Vhi plan?");
    expect(status(vhi.root)).toContain("Vhi only refunds online sessions if your plan's table of benefits includes them");
  });

  it("handles unlisted plans and plans with no cover", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "laya", layout: "compact" });
    await user.selectOptions(ui.getByLabelText("Your Laya plan"), "__unlisted__");
    expect(status(root)).toBe("Let's check your plan togetherOn a free Care Call we'll go through what your plan pays back for therapy.");
    expect(root.getElementById("estimate")!.hidden).toBe(true);
    await user.selectOptions(ui.getByLabelText("Your Laya plan"), "Simply Connect Care");
    expect(status(root)).toContain("Laya Simply Connect Care doesn't list cover for individual therapy");
    expect(ctaLinks(root)[0][0]).toBe("Book with a therapist Laya recognises");
  });

  it("falls back to the full calculator without an insurer we hold plans for", () => {
    const { root } = mount({ insurer: "level-health", layout: "compact" });
    expect(root.querySelector("h2")!.textContent).toBe("What does a session cost once you've claimed?");
  });

  it("tells the dataLayer about the booking button, without insurance details", async () => {
    const user = userEvent.setup();
    const { root, ui } = mount({ insurer: "vhi", layout: "compact", "book-href": "#book-therapy" });
    await user.selectOptions(ui.getByLabelText("Your Vhi plan"), "Health Access");
    await user.click(ui.getByRole("button", { name: "Show the breakdown", hidden: true }));
    root.querySelector<HTMLAnchorElement>('a[data-track="book_here"]')!.addEventListener("click", (e) => e.preventDefault());
    await user.click(ui.getByRole("link", { name: /Book with a therapist/ }));
    expect(pushed).toEqual([
      { event: "fettle_insurance_calculator", calculator_action: "started" },
      { event: "fettle_insurance_calculator", calculator_action: "workings_opened" },
      { event: "fettle_insurance_calculator", calculator_action: "book_here" },
    ]);
    expect(JSON.stringify(pushed)).not.toMatch(/vhi|health access/i);
  });
});
