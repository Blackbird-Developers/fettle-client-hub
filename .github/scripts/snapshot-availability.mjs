// Records today's therapist availability for the admin Availability page's
// "Availability vs bookings" view. Calls admin-availability one step at a
// time: the plan (who to check), then a few therapists per call. Only
// counts reach these logs.

const FUNCTION_URL = process.env.FUNCTION_URL;
const CRON_SECRET = process.env.CRON_SECRET;
const CALL_TIMEOUT_MS = 170_000;
const ATTEMPTS = 3;

if (!FUNCTION_URL || !CRON_SECRET) {
  console.error("FUNCTION_URL and CRON_SECRET must be set");
  process.exit(1);
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

async function callStep(label, payload) {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    let status = "no response";
    try {
      const response = await fetch(FUNCTION_URL, {
        method: "POST",
        headers: { "x-cron-secret": CRON_SECRET, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      status = String(response.status);
      if (response.ok) return await response.json();
      const text = await response.text();
      let message = "";
      try {
        message = JSON.parse(text).error ?? "";
      } catch {
        // not JSON
      }
      status += message ? ` (${String(message).slice(0, 200)})` : "";
      if (response.status >= 400 && response.status < 500) {
        throw Object.assign(new Error(`${label}: ${status}`), { final: true });
      }
    } catch (error) {
      if (error.final) throw error;
      if (error.name === "TimeoutError") status = "timed out";
      else if (status === "no response") status += ` (${error.message})`;
    }
    console.log(`${label}: attempt ${attempt} failed after ${seconds(Date.now() - started)} — ${status}`);
    if (attempt >= ATTEMPTS) throw new Error(`${label} failed ${ATTEMPTS} times`);
    await new Promise((resolve) => setTimeout(resolve, 5_000 * attempt));
  }
}

const started = Date.now();
const plan = await callStep("plan", { step: "plan" });
console.log(`${plan.sources.length} therapist services to check`);

let saved = 0;
let failed = 0;
let acuityRequests = 0;
for (let i = 0; i < plan.sources.length; i += plan.perStep) {
  const batch = plan.sources.slice(i, i + plan.perStep);
  const part = await callStep(`snapshot ${i + 1}–${i + batch.length}`, {
    step: "snapshot",
    takenAt: plan.takenAt,
    sources: batch,
  });
  saved += part.saved;
  failed += part.failed;
  acuityRequests += part.acuityRequests;
  console.log(`  ${part.saved} saved, ${part.failed} failed, ${part.acuityRequests} Acuity requests (${seconds(part.durationMs)})`);
}
console.log(`Done in ${seconds(Date.now() - started)}: ${saved} saved, ${failed} failed, ${acuityRequests} Acuity requests`);
if (failed > saved / 2) {
  console.error("More than half the therapists couldn't be checked");
  process.exit(1);
}
