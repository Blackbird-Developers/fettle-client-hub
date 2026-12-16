// The My Fettle part of the two bundle emails, "running low" and "used up".
// A client with a My Fettle account is sent there to manage and top up their
// bundle; a client without one is invited to make a free account with the
// same email address. Used by book-with-package (low), send-credits-depleted
// (used up) and acuity-bundle-webhook (both, for bundles used outside My
// Fettle). Pure: no Deno or network imports, so the admin Email page renders
// it too.

import { buttonBlock, escapeHtml, textBlock } from "./emailLayout.ts";

export const MY_FETTLE_URLS = {
  dashboard: "https://my.fettle.ie/dashboard",
  bundles: "https://my.fettle.ie/packages",
  signup: "https://my.fettle.ie/signup",
} as const;

export interface BundlePortalInput {
  /**
   * Whether this email address has a My Fettle account. Hub bookings always
   * do, so the hub's own sends leave it out.
   */
  hasAccount?: boolean;
  /**
   * The bundle's Acuity code. Bundles bought on the website or in Acuity
   * often carry no email, so they only show in My Fettle once the code is
   * added. Left out when unknown (hub bookings).
   */
  bundleCode?: string | null;
}

/** The bundle code as shown in the email, or null. */
export function cleanBundleCode(code: string | null | undefined): string | null {
  const trimmed = (code ?? "").trim();
  return trimmed ? trimmed.toUpperCase() : null;
}

/** "Make it easier" lines and the button, after the email's own message. */
export function portalBlocks(stage: "low" | "used_up", input: BundlePortalInput): string[] {
  const hasAccount = input.hasAccount !== false;
  const code = cleanBundleCode(input.bundleCode);

  if (hasAccount) {
    return stage === "low"
      ? [
          textBlock(
            "In My Fettle you can see how many sessions you have left, book or move a session and top up your bundle, all in one place.",
          ),
          buttonBlock("Manage my bundle", MY_FETTLE_URLS.dashboard),
          ...(code ? [codeHint(code)] : []),
        ]
      : [buttonBlock("Buy my next bundle", MY_FETTLE_URLS.bundles)];
  }

  const what = stage === "low"
    ? "see how many sessions you have left, book or move a session and top up your bundle"
    : "buy your next bundle and book or move your sessions";
  return [
    textBlock(
      `<strong>Manage your sessions in one place.</strong> Create a free My Fettle account with this email address to ${what}.`,
    ),
    buttonBlock("Create my free account", MY_FETTLE_URLS.signup),
    ...(stage === "low" && code ? [codeHint(code)] : []),
  ];
}

function codeHint(code: string): string {
  return textBlock(
    `If your bundle isn&rsquo;t showing in My Fettle, add it with your bundle code <strong>${escapeHtml(code)}</strong> when you book.`,
    "small",
  );
}
