// Keeps the stripe_payments copy behind the admin Overview's "First 30 days"
// board up to date by calling the stripe-payments-mirror edge function one
// step at a time (see its index.ts):
//   1. plan   — the date ranges for this run
//   2. range  — re-copy the last 90 days (refunds land late)
//   3. state  — mark the data as refreshed
//   4. range  — history ranges, newest first, until the copy is complete
//   5. state  — save this run's counts
//
// Run by .github/workflows/admin-snapshots.yml with FUNCTION_URL and
// CRON_SECRET set. PRIVACY: responses carry only counts; this prints counts,
// timings and statuses only.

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
      if (response.ok) {
        const data = await response.json();
        console.log(`${label}: ok in ${seconds(Date.now() - started)}`);
        return data;
      }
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
const summary = { refreshed: 0, backfillRanges: 0, backfilled: 0, refundsRead: true, feesRead: true };

try {
  const plan = await callStep("plan", { step: "plan" });
  console.log(`  ${plan.refreshRanges.length} refresh ranges, ${plan.backfillRanges.length} history ranges`);

  for (const [minDate, maxDate] of plan.refreshRanges) {
    const part = await callStep(`refresh ${minDate} to ${maxDate}`, { step: "range", minDate, maxDate });
    summary.refreshed += part.saved;
    if (!part.refundsRead) summary.refundsRead = false;
    if (part.feesRead === false) summary.feesRead = false;
  }
  await callStep("mark refreshed", { step: "state", refreshed: true });

  for (const [minDate, maxDate] of plan.backfillRanges) {
    const part = await callStep(`history ${minDate} to ${maxDate}`, { step: "range", minDate, maxDate, backfill: true });
    summary.backfillRanges++;
    summary.backfilled += part.saved;
    if (!part.refundsRead) summary.refundsRead = false;
    if (part.feesRead === false) summary.feesRead = false;
  }

  summary.durationMs = Date.now() - started;
  await callStep("save summary", { step: "state", summary });
  console.log(`Done in ${seconds(summary.durationMs)}: ${JSON.stringify(summary)}`);
} catch (error) {
  await callStep("save error", { step: "state", error: String(error.message).slice(0, 500) }).catch(() => {});
  console.error(error.message);
  process.exit(1);
}
