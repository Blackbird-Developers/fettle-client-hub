// The "bundle running low" email, sent when a booking leaves a bundle with 1
// or 2 sessions: by book-with-package for My Fettle bookings, and by
// acuity-bundle-webhook for bundles used on the website or in Acuity. Kept
// apart from index.ts so the admin Email page can show it with sample data
// (src/lib/hubEmails.ts). Pure: no Deno or network imports.

import { contactFooter, detailsBlock, emailLink, emailLayout, escapeHtml, textBlock } from "../_shared/emailLayout.ts";
import { type BundlePortalInput, MY_FETTLE_URLS, cleanBundleCode, portalBlocks } from "../_shared/bundleEmail.ts";

export interface LowCreditEmailInput extends BundlePortalInput {
  firstName: string;
  packageName: string;
  remainingSessions: number;
}

export function lowCreditEmail(input: LowCreditEmailInput): { subject: string; html: string } {
  const { remainingSessions } = input;
  const hasAccount = input.hasAccount !== false;
  const firstName = escapeHtml(input.firstName?.trim() || "there");
  const packageName = escapeHtml(input.packageName);
  const code = cleanBundleCode(input.bundleCode);
  const sessions = `${remainingSessions} session${remainingSessions === 1 ? "" : "s"}`;
  const buyNext = hasAccount ? emailLink(MY_FETTLE_URLS.bundles, "buy your next bundle") : "buy your next bundle";
  return {
    // Unchanged since the hub's first version: the admin Email page sorts
    // Resend's history into email types by subject (admin-hub-emails/logic.ts).
    subject: `Only ${remainingSessions} Session${remainingSessions === 1 ? '' : 's'} Remaining in Your Package`,
    html: emailLayout({
      title: "Your bundle is running low",
      preview: `${sessions} left in your ${packageName}.`,
      heading: `You have ${sessions} left, ${firstName}`,
      blocks: [
        detailsBlock([
          ["Bundle", packageName],
          ["Sessions left", String(remainingSessions)],
          ...(code ? [["Bundle code", escapeHtml(code)] as [string, string]] : []),
        ]),
        textBlock(`To keep your sessions going without a gap, you can ${buyNext} before this one runs out.`),
        ...portalBlocks("low", input),
      ],
      footer: contactFooter(),
    }),
  };
}
