// The "bundle running low" email: book-with-package sends it when a bundle
// booking leaves 1 or 2 credits. Kept apart from index.ts so the admin Email
// page can show it with sample data (src/lib/hubEmails.ts). Pure: no Deno or
// network imports.

import { buttonBlock, contactFooter, detailsBlock, emailLayout, escapeHtml, textBlock } from "../_shared/emailLayout.ts";

const PACKAGES_URL = "https://my.fettle.ie/dashboard";

export interface LowCreditEmailInput {
  firstName: string;
  packageName: string;
  remainingSessions: number;
}

export function lowCreditEmail(input: LowCreditEmailInput): { subject: string; html: string } {
  const { remainingSessions } = input;
  const firstName = escapeHtml(input.firstName?.trim() || "there");
  const packageName = escapeHtml(input.packageName);
  const sessions = `${remainingSessions} session${remainingSessions === 1 ? "" : "s"}`;
  return {
    subject: `Only ${remainingSessions} Session${remainingSessions === 1 ? '' : 's'} Remaining in Your Package`,
    html: emailLayout({
      title: "Your package is running low",
      preview: `${sessions} remaining in your ${packageName}.`,
      heading: `You have ${sessions} left, ${firstName}`,
      blocks: [
        detailsBlock([
          ["Package", packageName],
          ["Sessions remaining", String(remainingSessions)],
        ]),
        textBlock("To keep booking without a gap, you can buy a new package before your sessions run out."),
        buttonBlock("View packages", PACKAGES_URL),
      ],
      footer: contactFooter(),
    }),
  };
}
