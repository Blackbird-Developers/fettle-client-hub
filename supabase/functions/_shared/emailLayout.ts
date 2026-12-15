// The one design for every email the hub sends: Fettle's logo and colours, a
// heading, an optional line under it, the email's own blocks, and a short
// footer. Change the look here and every email follows. The portal invites
// (portal-adoption-emails/templates.ts) keep the content team's body and use
// only the logo, page and footer styles from here.
//
// Everything passed in is HTML: escape names, addresses and anything typed by
// a client or visitor with escapeHtml first. Pure: no Deno or network imports,
// so the admin Email page (src/lib/hubEmails.ts) renders the same code.

export const EMAIL_COLOURS = {
  orange: "#f47d31",
  orangeDark: "#c2410c",
  ink: "#1c1e24",
  body: "#5d544b",
  muted: "#7d7269",
  line: "#efe9e2",
  page: "#f5f3f0",
  soft: "#fbf9f6",
} as const;

export const EMAIL_FONT = "Arial, Helvetica, sans-serif";

/** Fettle's phone number, as on fettle.ie. The link has the country code so it dials from any phone. */
export const FETTLE_PHONE = { display: "01 913 1090", href: "tel:+35319131090" } as const;

// Served from the hub (public/email/fettle-logo.png), so it does not depend
// on another service.
const LOGO_URL = "https://my.fettle.ie/email/fettle-logo.png";

const { orange: ORANGE, orangeDark: ORANGE_DARK, ink: INK, body: BODY, muted: MUTED, line: LINE, page: PAGE, soft: SOFT } =
  EMAIL_COLOURS;
const FONT = EMAIL_FONT;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A link in running text. The address is escaped here. */
export function emailLink(href: string, label: string): string {
  return `<a href="${escapeHtml(href)}" style="color:${ORANGE_DARK}; text-decoration:underline;">${label}</a>`;
}

function detailRow(label: string, value: string, last: boolean): string {
  return `<tr><td style="padding:${last ? "11px 0 0 0" : "11px 0"};${last ? "" : ` border-bottom:1px solid ${LINE};`} font-family:${FONT};">
<div style="font-size:12px; line-height:16px; font-weight:800; text-transform:uppercase; letter-spacing:1px; color:${MUTED}; padding-bottom:2px;">${label}</div>
<div style="font-size:16px; line-height:23px; font-weight:700; color:${INK};">${value}</div>
</td></tr>`;
}

/** The soft card of labelled facts: when, therapist, amount and so on. */
export function detailsBlock(rows: [label: string, value: string][]): string {
  return `
          <!-- DETAILS -->
          <tr>
            <td class="mobile-pad" style="padding:22px 40px 0 40px;">
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background:${SOFT}; border:1px solid ${LINE}; border-radius:18px; border-collapse:separate !important;">
                <tr>
                  <td class="card-pad" style="padding:6px 24px 16px 24px;">
                    <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
${rows.map(([label, value], i) => detailRow(label, value, i === rows.length - 1)).join("\n")}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
`;
}

/** The same soft card around something someone wrote. Keeps its line breaks. */
export function messageBlock(message: string): string {
  return `
          <!-- MESSAGE -->
          <tr>
            <td class="mobile-pad" style="padding:16px 40px 0 40px;">
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background:${SOFT}; border:1px solid ${LINE}; border-radius:18px; border-collapse:separate !important;">
                <tr>
                  <td style="padding:16px 20px; font-family:${FONT}; font-size:16px; line-height:25px; color:${INK}; white-space:pre-wrap; word-break:break-word;">${message}</td>
                </tr>
              </table>
            </td>
          </tr>
`;
}

/** A centred line or two of text between the other blocks. */
export function textBlock(html: string, size: "normal" | "small" = "normal"): string {
  const type = size === "small"
    ? `font-size:14px; line-height:22px; color:${MUTED};`
    : `font-size:16px; line-height:25px; color:${BODY};`;
  return `
          <!-- TEXT -->
          <tr>
            <td class="mobile-pad" align="center" style="padding:18px 40px 0 40px; font-family:${FONT}; ${type} word-break:break-word;">${html}</td>
          </tr>
`;
}

/** The email's one button. The address is escaped here. */
export function buttonBlock(label: string, href: string): string {
  return `
          <!-- BUTTON -->
          <tr>
            <td class="mobile-pad" align="center" style="padding:24px 40px 0 40px;">
              <a class="button" href="${escapeHtml(href)}" target="_blank" style="display:inline-block; background:${ORANGE}; color:#ffffff; font-family:${FONT}; font-size:16px; line-height:20px; font-weight:700; padding:14px 30px; border-radius:999px;">${label}</a>
            </td>
          </tr>
`;
}

/** The last line of the footer. */
export function signOff(text: string): string {
  return `<div style="padding-top:14px; font-size:13px; color:${MUTED};">${text}</div>`;
}

/** The footer for client emails that need only a contact address. */
export function contactFooter(email = "hello@fettle.ie", question = "Questions?"): string {
  return `${question} ${emailLink(`mailto:${email}`, email)}
              ${signOff("Warmly, the Fettle Team")}`;
}

/** Fettle's logo row. Styled alt text stands in when a mail app hides images. */
export const LOGO_ROW = `
          <!-- LOGO (styled alt text stands in when a mail app hides images) -->
          <tr>
            <td align="center" style="padding:26px 40px 4px 40px;">
              <img src="${LOGO_URL}" alt="Fettle.ie" width="520" style="width:100%; max-width:520px; height:auto; color:${ORANGE}; font-family:${FONT}; font-size:30px; line-height:40px; font-weight:800; text-align:center;" />
            </td>
          </tr>
`;

/** The white card every email sits in. */
export const CARD_STYLE =
  `width:600px; max-width:600px; background:#ffffff; border-radius:24px; border-top:6px solid ${ORANGE};`;

export interface EmailLayoutInput {
  /** The document title: some mail apps show it. */
  title: string;
  /** The grey text after the subject in the inbox list. */
  preview: string;
  heading: string;
  /** The line under the heading. */
  intro?: string;
  /** Blocks from this file, in order. */
  blocks: string[];
  footer: string;
}

export function emailLayout(input: EmailLayoutInput): string {
  const intro = input.intro
    ? `
              <div style="font-size:16px; line-height:25px; color:${BODY}; padding-top:8px;">${input.intro}</div>`
    : "";
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${input.title}</title>
  <style>
    body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
    table { border-collapse: collapse !important; }
    img { border: 0; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic; display: block; }
    body { margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: ${PAGE}; }
    a { text-decoration: none; }
    @media screen and (max-width: 640px) {
      .container { width: 100% !important; }
      .mobile-pad { padding-left: 18px !important; padding-right: 18px !important; }
      .card-pad { padding: 4px 20px 16px 20px !important; }
      .hero-title { font-size: 26px !important; line-height: 32px !important; }
      .button { display: block !important; width: 100% !important; box-sizing: border-box !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background:${PAGE};">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0; mso-hide:all;">${input.preview}</div>
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background:${PAGE};">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" border="0" cellspacing="0" cellpadding="0" class="container" style="${CARD_STYLE}">
${LOGO_ROW}
          <!-- HEADING -->
          <tr>
            <td class="mobile-pad" align="center" style="padding:10px 40px 0 40px; font-family:${FONT};">
              <div class="hero-title" style="font-size:28px; line-height:34px; font-weight:800; color:${INK};">${input.heading}</div>${intro}
            </td>
          </tr>
${input.blocks.join("")}
          <!-- FOOTER -->
          <tr>
            <td class="mobile-pad" align="center" style="padding:22px 40px 28px 40px; font-family:${FONT}; font-size:14px; line-height:22px; color:${MUTED};">
              ${input.footer}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
