// The delivery check's two emails. Neither goes to a client:
//   - the test email goes to Resend's test inbox (delivered@resend.dev),
//     which accepts it and reports it delivered without anyone receiving it
//   - the alert goes to DEFAULT_ALERT_TO (logic.ts) when a scheduled check fails
// Pure: no Deno or network imports.

import { buttonBlock, emailLayout, escapeHtml, signOff, textBlock } from "../_shared/emailLayout.ts";
import { ADMIN_PAGE_URL, type CheckRun, RESEND_TEST_TO } from "./logic.ts";

export const CHECK_FROM = "Fettle Delivery Check <noreply@notifications.fettle.ie>";
/** Tags Resend keeps on both emails. Not hub_type, so resend-webhook ignores them. */
export const CHECK_TAG = { name: "fettle_check", value: "delivery" } as const;

export interface CheckEmail {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

const dublinTime = new Intl.DateTimeFormat("en-IE", {
  timeZone: "Europe/Dublin",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function testEmail(at: Date): CheckEmail {
  const when = dublinTime.format(at);
  return {
    from: CHECK_FROM,
    to: [RESEND_TEST_TO],
    subject: `[Delivery check] ${when}`,
    html: emailLayout({
      title: "Delivery check",
      preview: "Fettle's daily email delivery check",
      heading: "Delivery check",
      blocks: [textBlock(`Fettle's daily email delivery check, ${escapeHtml(when)}. This goes to Resend's test inbox only.`)],
      footer: signOff("Fettle"),
    }),
    text: `Fettle's daily email delivery check, ${when}. This goes to Resend's test inbox only.`,
  };
}

const STATUS_WORD = { pass: "OK", warn: "Worth a look", fail: "Problem" } as const;
const CHECK_NAME = {
  sends: "Emails sent in the last 24 hours",
  schedules: "Scheduled email jobs",
  resend: "Test email",
  domain: "Sending domain",
} as const;

export function alertEmail(run: CheckRun, at: Date, to: string[]): CheckEmail {
  const when = dublinTime.format(at);
  const lines = run.checks.map((check) => `${CHECK_NAME[check.id]}: ${STATUS_WORD[check.status]}. ${check.summary}`);
  const listHtml = run.checks
    .map(
      (check) =>
        `<p style="margin:0 0 10px 0;"><strong>${CHECK_NAME[check.id]}: ${STATUS_WORD[check.status]}.</strong> ${escapeHtml(check.summary)}</p>`,
    )
    .join("");
  return {
    from: CHECK_FROM,
    to,
    subject: "Email delivery check found a problem",
    html: emailLayout({
      title: "Email delivery check",
      preview: "Some hub emails may not have reached people",
      heading: "Email delivery check found a problem",
      intro: `Today's check (${escapeHtml(when)}) found something that needs a look.`,
      blocks: [textBlock(listHtml), buttonBlock("Open the delivery check", ADMIN_PAGE_URL)],
      footer: signOff("Sent by the hub's daily email check"),
    }),
    text: [
      `Today's email delivery check (${when}) found something that needs a look.`,
      "",
      ...lines,
      "",
      `Open the delivery check: ${ADMIN_PAGE_URL}`,
    ].join("\n"),
  };
}
