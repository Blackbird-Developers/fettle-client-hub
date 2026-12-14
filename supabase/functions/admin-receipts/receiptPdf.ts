// Draws one receipt as an A4 PDF, in the layout of the receipts the Netlify
// receipt tool sent (sample FE6015T): logo, "Receipt", issuer, who it's to
// and the number, one line with quantity and price, the total, then the
// therapist, session date and accreditation. The logo is the current
// Fettle.ie one (./receiptLogo.ts), as on the website and the hub's emails.
//
// Uses the PDF standard fonts (no font files to fetch); ./receipt.ts makes
// every piece of text safe for them. Imported only by ./index.ts.

import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";
import { type IssuedReceipt, ISSUER, euro, pdfSafeText, sessionDateLabel, wrapText } from "./receipt.ts";
import { LOGO_COLOURS, LOGO_PATHS, LOGO_WIDTH } from "./receiptLogo.ts";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 48;

const INK = rgb(0.1, 0.1, 0.1);
const TEXT = rgb(0.2, 0.2, 0.2);
const GREY = rgb(0.42, 0.42, 0.42);
const LABEL = rgb(0.54, 0.54, 0.54);
const LOGO_DRAWN_WIDTH = 132;
const BAND = rgb(0.953, 0.953, 0.949);
const RULE = rgb(0.886, 0.886, 0.886);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
}

export async function receiptPdf(receipt: IssuedReceipt): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Receipt ${receipt.receiptNumber}`);
  doc.setAuthor("Fettle");
  doc.setCreator("Fettle Hub");
  doc.setProducer("Fettle Hub");

  const page = doc.addPage(A4);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.CourierBold),
  };
  draw(page, fonts, receipt);
  return await doc.save();
}

function draw(page: PDFPage, fonts: Fonts, receipt: IssuedReceipt) {
  const [pageWidth, pageHeight] = A4;
  const left = MARGIN;
  const right = pageWidth - MARGIN;
  const width = right - left;
  // Positions below are measured from the top of the page, like the sample.
  const y = (top: number) => pageHeight - top;

  const text = (s: string, x: number, top: number, size: number, font: PDFFont, color = TEXT) =>
    page.drawText(pdfSafeText(s), { x, y: y(top), size, font, color });
  const textRight = (s: string, xRight: number, top: number, size: number, font: PDFFont, color = TEXT) => {
    const safe = pdfSafeText(s);
    page.drawText(safe, { x: xRight - font.widthOfTextAtSize(safe, size), y: y(top), size, font, color });
  };
  const textCentre = (s: string, xCentre: number, top: number, size: number, font: PDFFont, color = TEXT) => {
    const safe = pdfSafeText(s);
    page.drawText(safe, { x: xCentre - font.widthOfTextAtSize(safe, size) / 2, y: y(top), size, font, color });
  };
  // A euro amount, right-aligned. The € is drawn on its own with a small gap:
  // viewers draw the standard fonts with their own Helvetica, and some set a
  // bold € so wide that it runs into the first digit.
  const amountRight = (amount: number, xRight: number, top: number, size: number, font: PDFFont, color = TEXT) => {
    const digits = euro(amount).slice(1);
    const digitsX = xRight - font.widthOfTextAtSize(digits, size);
    page.drawText(digits, { x: digitsX, y: y(top), size, font, color });
    page.drawText("€", { x: digitsX - font.widthOfTextAtSize("€", size) - size * 0.12, y: y(top), size, font, color });
  };
  const rule = (top: number) =>
    page.drawLine({ start: { x: left, y: y(top) }, end: { x: right, y: y(top) }, thickness: 0.75, color: RULE });

  // Logo: SVG paths, placed by their top-left corner.
  const scale = LOGO_DRAWN_WIDTH / LOGO_WIDTH;
  for (const { d, colour } of LOGO_PATHS) {
    page.drawSvgPath(d, { x: left, y: y(84), scale, color: hex(LOGO_COLOURS[colour]) });
  }

  // Title and issuer.
  text("Receipt", left, 176, 24, fonts.bold, INK);
  text(ISSUER.name, left, 197, 9.5, fonts.regular, GREY);
  text(ISSUER.address, left, 211, 9.5, fonts.regular, GREY);

  // Who it's to, and the number.
  text("TO", left, 246, 8, fonts.regular, LABEL);
  text(receipt.clientName, left, 264, 13, fonts.bold, INK);
  text(receipt.clientEmail, left, 279, 9.5, fonts.regular, GREY);
  textRight("Receipt number", right, 246, 8.5, fonts.regular, LABEL);
  textRight(receipt.receiptNumber, right, 264, 13, fonts.mono, INK);

  // The line: description, quantity, unit price, amount.
  const qtyX = left + width * 0.62;
  const unitX = left + width * 0.83;
  const bandTop = 302;
  page.drawRectangle({ x: left, y: y(bandTop + 26), width, height: 26, color: BAND });
  page.drawLine({ start: { x: left, y: y(bandTop + 26) }, end: { x: right, y: y(bandTop + 26) }, thickness: 0.75, color: RULE });
  text("DESCRIPTION", left + 10, bandTop + 17, 8.5, fonts.bold, GREY);
  textCentre("QTY", qtyX, bandTop + 17, 8.5, fonts.bold, GREY);
  textRight("UNIT PRICE", unitX + 12, bandTop + 17, 8.5, fonts.bold, GREY);
  textRight("AMOUNT", right - 10, bandTop + 17, 8.5, fonts.bold, GREY);

  const rowTop = bandTop + 26 + 24;
  const descriptionLines = wrapText(pdfSafeText(receipt.description), width * 0.5, (s) => fonts.regular.widthOfTextAtSize(s, 10.5));
  descriptionLines.forEach((line, i) => text(line, left + 10, rowTop + i * 14, 10.5, fonts.regular, TEXT));
  const total = receipt.amount * receipt.quantity;
  textCentre(String(receipt.quantity), qtyX, rowTop, 10.5, fonts.regular);
  amountRight(receipt.amount, unitX + 12, rowTop, 10.5, fonts.regular);
  amountRight(total, right - 10, rowTop, 10.5, fonts.bold, INK);

  // Total, in a rounded box on the right.
  const totalWidth = fonts.bold.widthOfTextAtSize(`Total: ${euro(total)}`, 12) + 12 * 0.12;
  const boxWidth = totalWidth + 32;
  const boxTop = rowTop + (descriptionLines.length - 1) * 14 + 24;
  const boxHeight = 30;
  page.drawSvgPath(roundedRect(boxWidth, boxHeight, 6), { x: right - boxWidth, y: y(boxTop), color: BAND });
  text("Total:", right - boxWidth + 16, boxTop + 19.5, 12, fonts.bold, INK);
  amountRight(total, right - 16, boxTop + 19.5, 12, fonts.bold, INK);

  // Therapist, session date and accreditation.
  const detailsTop = boxTop + boxHeight + 22;
  rule(detailsTop);
  const half = left + width / 2;
  text("THERAPIST NAME", left, detailsTop + 24, 8, fonts.regular, LABEL);
  text(receipt.therapistName, left, detailsTop + 40, 10.5, fonts.regular);
  text("SESSION DATE", half, detailsTop + 24, 8, fonts.regular, LABEL);
  text(sessionDateLabel(receipt.sessionStart), half, detailsTop + 40, 10.5, fonts.regular);
  if (receipt.accreditation) {
    text("THERAPIST ACCREDITATION", left, detailsTop + 64, 8, fonts.regular, LABEL);
    wrapText(pdfSafeText(receipt.accreditation), width, (s) => fonts.regular.widthOfTextAtSize(s, 10.5))
      .forEach((line, i) => text(line, left, detailsTop + 80 + i * 14, 10.5, fonts.regular));
  }
}

function hex(colour: string) {
  const n = parseInt(colour.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** An SVG path for a rectangle with rounded corners, drawn down from its top-left. */
function roundedRect(w: number, h: number, r: number): string {
  return [
    `M ${r} 0`,
    `H ${w - r}`,
    `Q ${w} 0 ${w} ${r}`,
    `V ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `H ${r}`,
    `Q 0 ${h} 0 ${h - r}`,
    `V ${r}`,
    `Q 0 0 ${r} 0`,
    "Z",
  ].join(" ");
}
