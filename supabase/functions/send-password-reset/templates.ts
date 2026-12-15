// The password reset email (send-password-reset). Kept apart from index.ts so
// the admin Email page can show it with sample data (src/lib/hubEmails.ts).
// Pure: no Deno or network imports.

import { buttonBlock, contactFooter, emailLayout, emailLink, escapeHtml, textBlock } from "../_shared/emailLayout.ts";

export interface PasswordResetEmailInput {
  /** Supabase's one-time recovery link. */
  resetLink: string;
}

export function passwordResetEmail(input: PasswordResetEmailInput): { subject: string; html: string } {
  const { resetLink } = input;
  return {
    subject: "Reset Your Password - Fettle",
    html: emailLayout({
      title: "Reset your password",
      preview: "Your link works for 1 hour.",
      heading: "Reset your password",
      intro: "We received a request to reset your password.",
      blocks: [
        buttonBlock("Reset password", resetLink),
        textBlock(
          "<strong>The link expires in 1 hour.</strong><br />If you didn&rsquo;t request this, you can safely ignore this email.",
        ),
        textBlock(
          `Having trouble with the button? Copy and paste this link:<br />${emailLink(resetLink, escapeHtml(resetLink))}`,
          "small",
        ),
      ],
      footer: contactFooter(),
    }),
  };
}
