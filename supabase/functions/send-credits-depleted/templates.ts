// The "bundle used up" email: sent when a bundle booking leaves 0 credits, so
// the last session is booked but may not have happened yet. Kept apart from
// index.ts so the admin Email page can show it with sample data
// (src/lib/hubEmails.ts). Pure: no Deno or network imports.

import { buttonBlock, contactFooter, detailsBlock, emailLayout, escapeHtml, textBlock } from "../_shared/emailLayout.ts";

const PACKAGES_URL = "https://my.fettle.ie/dashboard";

export interface CreditsDepletedEmailInput {
  firstName: string;
  packageName: string;
  totalSessionsCompleted: number;
}

export function creditsDepletedEmail(input: CreditsDepletedEmailInput): { subject: string; html: string } {
  const firstName = escapeHtml(input.firstName?.trim() || "there");
  const packageName = escapeHtml(input.packageName);
  return {
    subject: "You've completed your session package! 🎉",
    html: emailLayout({
      title: "Your package is used up",
      preview: `You&rsquo;ve used every session in your ${packageName}.`,
      heading: `You&rsquo;ve used all your package sessions, ${firstName}`,
      blocks: [
        detailsBlock([
          ["Package", packageName],
          ["Sessions used", String(input.totalSessionsCompleted)],
        ]),
        textBlock("Thank you for choosing Fettle. If you&rsquo;d like to continue, you can buy a new package in My Fettle."),
        buttonBlock("View packages", PACKAGES_URL),
      ],
      footer: contactFooter(),
    }),
  };
}
