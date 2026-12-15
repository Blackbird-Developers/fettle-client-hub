// The staff email sent when a client can't use a bundle code
// (redeem-package-code). Kept apart from index.ts so the admin Email page can
// show it with sample data (src/lib/hubEmails.ts). Pure: no Deno or network
// imports.

import { buttonBlock, detailsBlock, emailLayout, escapeHtml, signOff } from "../_shared/emailLayout.ts";

const ADMIN_BUNDLES_URL = "https://my.fettle.ie/admin/bundles";

// Short labels for the admin notification title.
export const REASON_LABEL: Record<string, string> = {
  wrong_email: "registered to a different email",
  used_up: "all sessions used",
  not_applicable: "for a different session type",
  expired: "bundle expired",
  invalid_code: "code not found",
  server_unavailable: "Acuity unavailable",
  server_error: "hub error",
  unsupported: "not a bundle the hub can link",
  claimed: "linked to another hub account",
};

// Labels for the facts staff need, in the order they're shown.
const DETAIL_LABELS: [string, string][] = [
  ["certificateEmail", "Bundle email in Acuity"],
  ["appointmentTypeID", "Acuity session type tried"],
  ["expiration", "Expires"],
  ["acuityErrors", "Acuity said"],
];

/** The email subject, also the admin notification's title. */
export function refusalTitle(who: string, code: string, reason: string): string {
  return `${who} couldn't use bundle code ${code} (${REASON_LABEL[reason] ?? reason})`;
}

export interface RefusalEmailInput {
  /** The client's name, or their email when the hub has no name. */
  who: string;
  userEmail: string;
  code: string;
  reason: string;
  /** What the hub told the client. */
  message: string;
  details: Record<string, unknown>;
}

/** The label and value rows the email shows, in order. */
export function refusalEmailRows(input: RefusalEmailInput): [string, string][] {
  const rows: [string, string][] = [
    ["Client", input.who === input.userEmail ? input.userEmail : `${input.who} (${input.userEmail})`],
    ["Code", input.code],
    ["Problem", REASON_LABEL[input.reason] ?? input.reason],
    ["What the hub told them", input.message],
  ];
  for (const [key, label] of DETAIL_LABELS) {
    const value = input.details[key];
    if (value === null || value === undefined || value === "") continue;
    rows.push([label, Array.isArray(value) ? value.join(" · ") : String(value)]);
  }
  return rows;
}

export function refusalEmailHtml(rows: [string, string][]): string {
  return emailLayout({
    title: "Bundle code refused",
    preview: "The hub refused a client&rsquo;s bundle code.",
    heading: "A client couldn&rsquo;t use their bundle code in the hub",
    intro: "This is the first time for this client and code.",
    blocks: [
      detailsBlock(rows.map(([label, value]) => [escapeHtml(label), escapeHtml(value)])),
      buttonBlock("Open bundles", ADMIN_BUNDLES_URL),
    ],
    footer: `It&rsquo;s also under the bell in the admin dashboard.
              ${signOff("Sent to Fettle staff by the hub")}`,
  });
}
