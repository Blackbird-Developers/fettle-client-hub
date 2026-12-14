// Receipts sent from the hub (Admin > Receipts, stage 2): the number series,
// what a receipt says, text the PDF fonts can draw, and the email that carries
// it. The PDF itself is drawn in ./receiptPdf.ts. Pure: no Deno or network
// imports, so the admin Email page and the tests can use it.
//
// The layout and wording follow the receipts the Netlify receipt tool sent
// (sample FE6015T, December 2026), with dates written the Irish way.

import type { ReceiptRow, ReceiptStatus } from "./logic.ts";

const TIME_ZONE = "Europe/Dublin";

/** Who issues the receipt, as on the Netlify tool's receipts. */
export const ISSUER = {
  name: "Kerwex Human Resources Limited",
  address: "Unit 1 Block K, Monavalley Business Park, Tralee, Co. Kerry",
} as const;

export const RECEIPT_FROM = "Fettle Operations Team <noreply@notifications.fettle.ie>";
/** Replies go to the inbox that sent receipts before the hub did. */
export const RECEIPT_REPLY_TO = "operations@fettle-therapy.com";

/** At most this many receipts per Send, so a slip can't email a whole month. */
export const MAX_SEND = 60;
/** A receipt amount above this is refused as a typing slip. */
export const MAX_AMOUNT = 1000;

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** The number series: prefix, running number (zero-padded to width), suffix. */
export interface ReceiptSeries {
  prefix: string;
  nextNumber: number;
  width: number;
  suffix: string;
}

/**
 * A receipt number split into its parts: letters (or hyphens) before and after
 * one run of digits, e.g. FE6015T is FE + 6015 + T. Null for anything else.
 */
export function parseReceiptNumber(text: string): { prefix: string; number: number; width: number; suffix: string } | null {
  const match = text.trim().match(/^([A-Za-z-]{0,12})(\d{1,9})([A-Za-z-]{0,12})$/);
  if (!match) return null;
  const [, prefix, digits, suffix] = match;
  const number = parseInt(digits, 10);
  if (!Number.isSafeInteger(number)) return null;
  return { prefix: prefix.toUpperCase(), number, width: digits.length, suffix: suffix.toUpperCase() };
}

/** The series that carries on straight after `last` (the last number used). */
export function seriesAfter(last: string): ReceiptSeries | null {
  const parts = parseReceiptNumber(last);
  if (!parts || parts.number >= 999_999_999) return null;
  return { prefix: parts.prefix, nextNumber: parts.number + 1, width: parts.width, suffix: parts.suffix };
}

/** The receipt number for `n` in the series (the next one by default). */
export function formatReceiptNumber(series: ReceiptSeries, n = series.nextNumber): string {
  return `${series.prefix}${String(n).padStart(series.width, "0")}${series.suffix}`;
}

// ---------------------------------------------------------------------------
// What the receipt says
// ---------------------------------------------------------------------------

/** Professional bodies by the code in the therapist directory (e.g. "apcpful"). */
const BODY_NAMES: Record<string, string> = {
  ACI: "Addiction Counsellors of Ireland",
  APCP: "Association for Professional Counselling and Psychotherapy",
  BABCP: "British Association for Behavioural and Cognitive Psychotherapies",
  BACP: "British Association for Counselling and Psychotherapy",
  IACP: "Irish Association for Counselling and Psychotherapy",
  IAHIP: "Irish Association of Humanistic and Integrative Psychotherapy",
  NAPCP: "National Association for Pastoral Counselling and Psychotherapy",
  PSI: "Psychological Society of Ireland",
};

/**
 * The therapist's professional body as the receipt shows it, e.g. "APCP
 * (Association for Professional Counselling and Psychotherapy)", from the
 * directory code ("apcpful", "iacppre"). A body not in the list shows as its
 * code; no code gives null, and the receipt leaves the line out.
 */
export function accreditationBody(code: string | null | undefined): string | null {
  const raw = String(code ?? "").toLowerCase().replace(/[\s_-]/g, "");
  const match = raw.match(/^([a-z]+?)(ful|full|pre)$/);
  if (!match) return null;
  const org = match[1].toUpperCase();
  const name = BODY_NAMES[org];
  return name ? `${org} (${name})` : org;
}

/** "10 December 2026, 19:00", in Dublin time. */
export function sessionDateLabel(start: string): string {
  const parts = new Intl.DateTimeFormat("en-IE", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(start));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")}`;
}

export const euro = (amount: number) => `€${amount.toFixed(2)}`;

/** One issued receipt, as stored in public.receipts. */
export interface IssuedReceipt {
  receiptNumber: string;
  appointmentId: number;
  clientName: string;
  clientEmail: string;
  description: string;
  quantity: number;
  amount: number;
  therapistName: string;
  accreditation: string | null;
  sessionStart: string;
}

// ---------------------------------------------------------------------------
// Which sessions can be sent a receipt
// ---------------------------------------------------------------------------

/**
 * Statuses the hub sends receipts for. "To check" needs staff to confirm the
 * amount; "Not paid" needs the payment recorded in Acuity first, so no one is
 * sent a receipt for a session nobody has paid for.
 */
export const SENDABLE: ReadonlySet<ReceiptStatus> = new Set(["ready", "check"]);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** An amount in euros with at most two decimals, above 0 and at most MAX_AMOUNT. */
export function validAmount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  if (Math.abs(cents - value * 100) > 1e-6 || cents <= 0 || cents > MAX_AMOUNT * 100) return null;
  return cents / 100;
}

/** What the receipt for one session says, before it has a number. */
export interface ReceiptDraft {
  appointmentId: number;
  clientName: string;
  clientEmail: string;
  description: string;
  amount: number;
  therapistName: string;
  accreditation: string | null;
  sessionStart: string;
  /** How the amount was found (AmountSource), or "staff" when staff typed or changed it. */
  amountSource: string;
}

export type DraftResult = { ok: true; draft: ReceiptDraft } | { ok: false; reason: string };

/**
 * The receipt for `row`, or why it can't have one. `typedAmount` is what
 * staff typed, if anything; "To check" rows need one unless the row already
 * has an amount and staff left it.
 */
export function receiptDraft(row: ReceiptRow, typedAmount: number | null | undefined, accreditation: string | null): DraftResult {
  if (!SENDABLE.has(row.status)) {
    const why: Record<ReceiptStatus, string> = {
      ready: "",
      check: "",
      unpaid: "No payment found. Record the payment in Acuity first.",
      free: "Nothing was paid, so there's no receipt to send.",
      insurer: "Billed to the insurer, so the client doesn't get a receipt.",
    };
    return { ok: false, reason: why[row.status] };
  }
  const clientName = `${row.firstName} ${row.lastName}`.replace(/\s+/g, " ").trim();
  if (!clientName) return { ok: false, reason: "The client has no name in Acuity." };
  const clientEmail = row.email.trim();
  if (!EMAIL.test(clientEmail)) return { ok: false, reason: "The client has no valid email in Acuity." };
  if (!row.therapist.trim()) return { ok: false, reason: "The session has no therapist." };

  const typed = typedAmount === null || typedAmount === undefined ? null : validAmount(typedAmount);
  if (typedAmount !== null && typedAmount !== undefined && typed === null) {
    return { ok: false, reason: `The amount must be above €0 and at most €${MAX_AMOUNT}.` };
  }
  const known = row.amount !== null && row.amount > 0 ? row.amount : null;
  if (row.status === "check" && typed === null) {
    return { ok: false, reason: "Check the amount, then type it in." };
  }
  const amount = typed ?? known;
  if (amount === null) return { ok: false, reason: "No amount." };
  if (validAmount(amount) === null) return { ok: false, reason: `The amount must be above €0 and at most €${MAX_AMOUNT}.` };

  return {
    ok: true,
    draft: {
      appointmentId: row.appointmentId,
      clientName,
      clientEmail,
      description: row.type.trim() || "Therapy session",
      amount,
      therapistName: row.therapist.trim(),
      accreditation,
      sessionStart: row.start,
      amountSource: typed !== null && typed !== known ? "staff" : row.source,
    },
  };
}

// ---------------------------------------------------------------------------
// Text the PDF can draw
// ---------------------------------------------------------------------------

// The PDF uses the standard Helvetica fonts, which draw Windows-1252
// (WinAnsi) characters only: Irish fadas, € and most Western European letters
// are fine; anything else is simplified so the PDF never fails to build.
const WIN_ANSI_EXTRAS = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const SPECIAL: Record<string, string> = { "ł": "l", "Ł": "L", "đ": "d", "Đ": "D", "ı": "i", "ħ": "h", "Ħ": "H" };

function winAnsi(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRAS.includes(char);
}

/** `text` with every character the PDF fonts can't draw simplified or replaced by "?". */
export function pdfSafeText(text: string): string {
  let out = "";
  for (const char of String(text ?? "").replace(/[\t\r\n]+/g, " ")) {
    if (winAnsi(char)) out += char;
    else if (SPECIAL[char]) out += SPECIAL[char];
    else {
      const plain = char.normalize("NFD").replace(/[̀-ͯ]/g, "");
      out += plain && [...plain].every(winAnsi) ? plain : "?";
    }
  }
  return out;
}

/** `text` broken into lines no wider than `maxWidth`, as `measure` sizes them. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // A word wider than the line is split by character.
    let rest = word;
    while (measure(rest) > maxWidth && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut--;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** Bytes as base64, for an email attachment or a download. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// The email
// ---------------------------------------------------------------------------

const ORANGE = "#f47d31";
const INK = "#1c1e24";
const BODY = "#5d544b";
const MUTED = "#7d7269";
const LINE = "#efe9e2";
const PAGE = "#f5f3f0";
const SOFT = "#fbf9f6";
const FONT = "Arial, Helvetica, sans-serif";
const LOGO_URL = "https://my.fettle.ie/email/fettle-logo.png";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The PDF's file name: receipt number and client name, e.g. FE6016T_Sam_Rivers.pdf. */
export function receiptFileName(receipt: Pick<IssuedReceipt, "receiptNumber" | "clientName">): string {
  const name = pdfSafeText(receipt.clientName)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return `${receipt.receiptNumber}${name ? `_${name}` : ""}.pdf`;
}

export function receiptSubject(receipt: Pick<IssuedReceipt, "receiptNumber" | "sessionStart">): string {
  return `Your therapy receipt ${receipt.receiptNumber} (${sessionDateLabel(receipt.sessionStart)})`;
}

/** The lines of the receipt, in the order the email lists them. */
function detailLines(receipt: IssuedReceipt): [string, string][] {
  return [
    ["Receipt number", receipt.receiptNumber],
    ["Session", receipt.description],
    ["Therapist", receipt.therapistName],
    ...(receipt.accreditation ? [["Accreditation", receipt.accreditation] as [string, string]] : []),
    ["Amount", euro(receipt.amount * receipt.quantity)],
  ];
}

export function receiptEmailText(receipt: IssuedReceipt): string {
  return [
    `Dear ${receipt.clientName},`,
    "",
    `Please find attached your receipt for your therapy session on ${sessionDateLabel(receipt.sessionStart)}.`,
    "",
    ...detailLines(receipt).map(([label, value]) => `${label}: ${value}`),
    "",
    "This receipt can be used to claim from your health insurance provider.",
    "",
    "Kind regards,",
    "Fettle, Therapy For All",
  ].join("\n");
}

export function receiptEmailHtml(receipt: IssuedReceipt): string {
  const when = escapeHtml(sessionDateLabel(receipt.sessionStart));
  const rows = detailLines(receipt)
    .map(
      ([label, value], i, all) => `
                      <tr>
                        <td style="padding:12px 0;${i < all.length - 1 ? ` border-bottom:1px solid ${LINE};` : ""} font-family:${FONT}; font-size:14px; line-height:20px; color:${MUTED}; width:140px; vertical-align:top;">${escapeHtml(label)}</td>
                        <td style="padding:12px 0;${i < all.length - 1 ? ` border-bottom:1px solid ${LINE};` : ""} font-family:${FONT}; font-size:15px; line-height:21px; color:${INK}; font-weight:600;">${escapeHtml(value)}</td>
                      </tr>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Your therapy receipt</title>
  <style>
    table { border-collapse: collapse !important; }
    img { border: 0; display: block; }
    body { margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: ${PAGE}; }
    @media screen and (max-width: 640px) {
      .container { width: 100% !important; }
      .mobile-pad { padding-left: 18px !important; padding-right: 18px !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background:${PAGE};">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0;">Receipt ${escapeHtml(receipt.receiptNumber)} for your session on ${when}.</div>
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background:${PAGE};">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <table role="presentation" width="600" border="0" cellspacing="0" cellpadding="0" class="container" style="width:600px; max-width:600px; background:#ffffff; border-radius:24px; border-top:6px solid ${ORANGE};">
          <tr>
            <td align="center" style="padding:26px 40px 4px 40px;">
              <img src="${LOGO_URL}" alt="Fettle.ie" width="520" style="width:100%; max-width:520px; height:auto; color:${ORANGE}; font-family:${FONT}; font-size:30px; line-height:40px; font-weight:800; text-align:center;" />
            </td>
          </tr>
          <tr>
            <td class="mobile-pad" style="padding:14px 40px 0 40px; font-family:${FONT}; font-size:16px; line-height:25px; color:${BODY};">
              <p style="margin:0 0 12px 0;">Dear ${escapeHtml(receipt.clientName)},</p>
              <p style="margin:0;">Please find attached your receipt for your therapy session on ${when}.</p>
            </td>
          </tr>
          <tr>
            <td class="mobile-pad" style="padding:20px 40px 0 40px;">
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background:${SOFT}; border:1px solid ${LINE}; border-radius:18px; border-collapse:separate !important;">
                <tr>
                  <td style="padding:6px 24px;">
                    <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">${rows}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="mobile-pad" style="padding:20px 40px 28px 40px; font-family:${FONT}; font-size:15px; line-height:24px; color:${BODY};">
              <p style="margin:0 0 16px 0;">This receipt can be used to claim from your health insurance provider.</p>
              <p style="margin:0;">Kind regards,<br />Fettle, Therapy For All</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
