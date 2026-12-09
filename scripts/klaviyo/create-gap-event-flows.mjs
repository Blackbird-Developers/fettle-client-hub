#!/usr/bin/env node
// Creates the three event-triggered gap flows in Fettle's Klaviyo account, as
// DRAFTS (docs/KLAVIYO_SYNC.md, "Gap flows"):
//   Hub | Missed free call        on Hub Intro Call Missed
//   Hub | Quote follow-up         on Hub Quoted
//   Hub | Cancelled session rebook on Hub Session Cancelled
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

const FROM = { from_email: "hello@fettle.ie", from_label: "Fettle Therapy", reply_to_email: "hello@email.fettle.ie" };
const prop = (name, filter) => ({ type: "profile-property", property: `properties['${name}']`, filter });
const notContinuing = prop("hub_not_continuing", { type: "boolean", operator: "equals", value: false });

const FLOWS = [
  {
    name: "Hub | Missed free call",
    metric: "Hub Intro Call Missed",
    template: { file: "missed-free-call.html", name: "Hub Flow - Missed free call" },
    delay: { unit: "hours", value: 2 },
    subject: "Sorry we missed you",
    preview: "Pick a new time for your free call.",
    // Still an enquiry: nobody who has since booked a paid session.
    conditions: [prop("hub_stage", { type: "string", operator: "equals", value: "enquiry" }), notContinuing],
  },
  {
    name: "Hub | Quote follow-up",
    metric: "Hub Quoted",
    template: { file: "quote-follow-up.html", name: "Hub Flow - Quote follow-up" },
    delay: { unit: "days", value: 2 },
    subject: "Your Fettle options, in one place",
    preview: "Everything you need to decide.",
    conditions: [prop("hub_stage", { type: "string", operator: "equals", value: "enquiry" }), notContinuing],
  },
  {
    name: "Hub | Cancelled session rebook",
    metric: "Hub Session Cancelled",
    template: { file: "cancelled-session-rebook.html", name: "Hub Flow - Cancelled session rebook" },
    delay: { unit: "days", value: 1 },
    subject: "Want to find a new time?",
    preview: "Rebooking takes a couple of minutes.",
    // Only if nothing else is booked.
    conditions: [prop("hub_next_session_booked", { type: "boolean", operator: "equals", value: false }), notContinuing],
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
            { temporary_id: "d1", type: "time-delay", data: { ...f.delay, timezone: "profile" }, links: { next: "e1" } },
            {
              temporary_id: "e1",
              type: "send-email",
              data: {
                status: "draft",
                message: {
                  name: f.name.replace("Hub | ", ""),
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
