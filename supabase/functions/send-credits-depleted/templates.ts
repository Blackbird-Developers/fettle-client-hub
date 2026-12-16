// The "bundle used up" email, sent when a booking uses a bundle's last
// session (so that session may not have happened yet): by
// send-credits-depleted for My Fettle bookings, and by acuity-bundle-webhook
// for bundles used on the website or in Acuity. Kept apart from index.ts so
// the admin Email page can show it with sample data (src/lib/hubEmails.ts).
// Pure: no Deno or network imports.

import { contactFooter, detailsBlock, emailLayout, escapeHtml, textBlock } from "../_shared/emailLayout.ts";
import { type BundlePortalInput, portalBlocks } from "../_shared/bundleEmail.ts";

export interface CreditsDepletedEmailInput extends Omit<BundlePortalInput, "bundleCode"> {
  firstName: string;
  packageName: string;
  totalSessionsCompleted: number;
  /** The therapist the last session is with, to offer to continue with them. Left out when unknown. */
  therapistName?: string | null;
}

export function creditsDepletedEmail(input: CreditsDepletedEmailInput): { subject: string; html: string } {
  const firstName = escapeHtml(input.firstName?.trim() || "there");
  const packageName = escapeHtml(input.packageName);
  const therapist = input.therapistName?.trim() ? escapeHtml(input.therapistName.trim()) : null;
  const where = input.hasAccount === false ? "" : " in My Fettle";
  const carryOn = therapist
    ? `If you&rsquo;d like to keep going with ${therapist}, you can buy a new bundle and book your next session${where}.`
    : `If you&rsquo;d like to continue, you can buy a new bundle and book your next session${where}.`;
  return {
    // Unchanged since the hub's first version: the admin Email page sorts
    // Resend's history into email types by subject (admin-hub-emails/logic.ts).
    subject: "You've completed your session package! 🎉",
    html: emailLayout({
      title: "Your bundle is used up",
      preview: `You&rsquo;ve used every session in your ${packageName}.`,
      heading: `You&rsquo;ve used all your bundle sessions, ${firstName}`,
      blocks: [
        detailsBlock([
          ["Bundle", packageName],
          ["Sessions used", String(input.totalSessionsCompleted)],
        ]),
        textBlock(`Thank you for choosing Fettle. ${carryOn}`),
        ...portalBlocks("used_up", { hasAccount: input.hasAccount }),
      ],
      footer: contactFooter(),
    }),
  };
}
