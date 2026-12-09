#!/usr/bin/env node
// Creates the two event-triggered enquiry flows (Plan 4, beside Ben's Plans 1 to 3) in Fettle's Klaviyo account, as
// DRAFTS (docs/KLAVIYO_SYNC.md, "Gap flows"):
//   Plan 4 | Missed free call   on Hub Intro Call Missed
//   Plan 4 | Quote follow-up    on Hub Quoted
//
// A flow can only start on a metric Klaviyo already has, and the hub's metrics
// exist once klaviyo-sync has sent one of each. The function's test mode does
// that: POST { "testEmail": "you@fettle.ie" } (going live, step 5). Run this
// after it. Events made by other tools under other integrations are ignored on
// purpose: only the "API" metrics are the hub's.
//
//   KLAVIYO_PRIVATE_KEY=pk_... node scripts/klaviyo/create-gap-event-flows.mjs --dry-run
//   KLAVIYO_PRIVATE_KEY=pk_... node scripts/klaviyo/create-gap-event-flows.mjs
//
// Needs scopes: Metrics read, Templates write, Flows write. Keep the key in
// .env.local or your shell, never in .env.

import { readFile } from "node:fs/promises";

const KEY = process.env.KLAVIYO_PRIVATE_KEY;
const DRY = process.argv.includes("--dry-run");
const API = "https://a.klaviyo.com/api";
const REVISION = "2025-01-15";
if (!KEY) {
  console.error("Set KLAVIYO_PRIVATE_KEY");
  process.exit(1);
}

// Same sender and house rules as Ben's Plans 1 to 3 (weekdays 10:00 Dublin,
// never to unsubscribed or Not continuing clients).
const FROM = { from_email: "hello@fettle.ie", from_label: "Fettle Therapy", reply_to_email: "hello@fettle.ie" };
const prop = (name, filter) => ({ type: "profile-property", property: `properties['${name}']`, filter });
const notContinuing = prop("hub_not_continuing", { type: "boolean", operator: "equals", value: false });
const subscribed = prop("hub_unsubscribed", { type: "boolean", operator: "equals", value: false });
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"];

const FLOWS = [
  {
    name: "Plan 4 | Missed free call (DRAFT, do not turn on)",
    metric: "Hub Intro Call Missed",
    template: { file: "missed-free-call.html", name: "Plan 4 - Missed free call" },
    delay: { unit: "days", value: 0 },
    subject: "Sorry we missed you",
    preview: "Pick a new time for your free call.",
    // Still an enquiry: nobody who has since booked a paid session.
    conditions: [prop("hub_stage", { type: "string", operator: "equals", value: "enquiry" }), notContinuing, subscribed],
  },
  {
    name: "Plan 4 | Quote follow-up (DRAFT, do not turn on)",
    metric: "Hub Quoted",
    template: { file: "quote-follow-up.html", name: "Plan 4 - Quote follow-up" },
    delay: { unit: "days", value: 2 },
    subject: "Your Fettle options, in one place",
    preview: "Everything you need to decide.",
    conditions: [prop("hub_stage", { type: "string", operator: "equals", value: "enquiry" }), notContinuing, subscribed],
  },

];

async function api(method, path, body) {
  if (DRY && method !== "GET") {
    console.log(`[dry-run] ${method} ${path}`);
    return { data: { id: `dry-run` } };
  }
  const resp = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Klaviyo-API-Key ${KEY}`,
      revision: REVISION,
      accept: "application/vnd.api+json",
      "content-type": "application/vnd.api+json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(`${method} ${path}: ${resp.status} ${JSON.stringify(json.errors ?? json).slice(0, 300)}`);
  return json;
}

async function apiMetricId(name) {
  let path = `/metrics?fields[metric]=name,integration&filter=${encodeURIComponent('equals(integration.name,"API")')}`;
  while (path) {
    const page = await api("GET", path);
    const hit = page.data.find((m) => m.attributes.name === name);
    if (hit) return hit.id;
    path = page.links?.next ? page.links.next.replace(API, "") : null;
  }
  return null;
}

for (const f of FLOWS) {
  const metricId = await apiMetricId(f.metric);
  if (!metricId) {
    console.log(`SKIP ${f.name}: Klaviyo has no API metric "${f.metric}" yet. Send the test events first.`);
    continue;
  }
  const html = await readFile(new URL(`./templates/${f.template.file}`, import.meta.url), "utf8");
  const tpl = await api("POST", "/templates", {
    data: { type: "template", attributes: { name: f.template.name, editor_type: "CODE", html } },
  });
  const flow = await api("POST", "/flows", {
    data: {
      type: "flow",
      attributes: {
        name: f.name,
        definition: {
          triggers: [{ type: "metric", id: metricId }],
          profile_filter: { condition_groups: f.conditions.map((c) => ({ conditions: [c] })) },
          entry_action_id: "d1",
          actions: [
            { temporary_id: "d1", type: "time-delay", data: { ...f.delay, delay_until_time: "10:00:00", delay_until_weekdays: WEEKDAYS, timezone: "Europe/Dublin" }, links: { next: "e1" } },
            {
              temporary_id: "e1",
              type: "send-email",
              data: {
                status: "draft",
                message: {
                  name: f.name.replace("Plan 4 | ", "").replace(" (DRAFT, do not turn on)", ""),
                  ...FROM,
                  subject_line: f.subject,
                  preview_text: f.preview,
                  template_id: tpl.data.id,
                  smart_sending_enabled: true,
                  add_tracking_params: true,
                },
              },
              links: { next: null },
            },
          ],
        },
      },
    },
  });
  console.log(`Created draft flow ${f.name}: https://www.klaviyo.com/flow/${flow.data.id}/edit`);
}
