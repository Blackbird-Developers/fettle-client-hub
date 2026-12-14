// The staff email sent when a client can't use a bundle code
// (redeem-package-code). Kept apart from index.ts so the admin Email page can
// show it with sample data (src/lib/hubEmails.ts). Pure: no Deno or network
// imports.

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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
  return `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #333; max-width: 600px;">
      <p>A client couldn't use their bundle code in the hub. This is the first time for this client and code.</p>
      <table style="border-collapse: collapse; width: 100%;">
        ${rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding: 6px 12px 6px 0; color: #6b7280; vertical-align: top; white-space: nowrap;">${escapeHtml(label)}</td><td style="padding: 6px 0;">${escapeHtml(value)}</td></tr>`,
          )
          .join("")}
      </table>
      <p>It's also under the bell in the <a href="${ADMIN_BUNDLES_URL}">admin dashboard</a>.</p>
    </div>`;
}
