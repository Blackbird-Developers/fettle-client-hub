import { describe, expect, it } from "vitest";
import type { ReceiptRow } from "./logic.ts";
import {
  type IssuedReceipt,
  MAX_AMOUNT,
  accreditationBody,
  bytesToBase64,
  formatReceiptNumber,
  parseReceiptNumber,
  pdfSafeText,
  receiptDraft,
  receiptEmailHtml,
  receiptEmailText,
  receiptFileName,
  receiptSubject,
  sessionDateLabel,
  seriesAfter,
  validAmount,
  wrapText,
} from "./receipt.ts";

// Sample data only: never a real client or therapist.
function row(overrides: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    appointmentId: 5001,
    start: "2026-12-10T19:00:00+0000",
    date: "2026-12-10",
    time: "19:00",
    startSerial: 46366.79,
    firstName: "Sam",
    lastName: "Sample",
    email: "sam@example.com",
    type: "Individual Session with Therapist A",
    therapist: "Therapist A",
    calendarId: 111,
    kind: "therapy",
    accreditation: "APCP Accredited",
    amount: 78,
    listPrice: 95,
    source: "bundle_order",
    detail: null,
    status: "ready",
    warnings: [],
    ...overrides,
  };
}

const receipt: IssuedReceipt = {
  receiptNumber: "FE6016T",
  appointmentId: 5001,
  clientName: "Sam <Sample>",
  clientEmail: "sam@example.com",
  description: "Individual Session with Therapist A",
  quantity: 1,
  amount: 78,
  therapistName: "Therapist A",
  accreditation: "APCP (Association for Professional Counselling and Psychotherapy)",
  sessionStart: "2026-12-10T19:00:00Z",
};

describe("receipt numbers", () => {
  it("splits a number into letters, digits and letters", () => {
    expect(parseReceiptNumber(" fe6015t ")).toEqual({ prefix: "FE", number: 6015, width: 4, suffix: "T" });
    expect(parseReceiptNumber("FET-0998")).toEqual({ prefix: "FET-", number: 998, width: 4, suffix: "" });
    expect(parseReceiptNumber("1043")).toEqual({ prefix: "", number: 1043, width: 4, suffix: "" });
  });

  it("refuses anything that isn't one", () => {
    for (const text of ["", "FE", "FE60A15T", "FE 6015T", "FE6015T!", "FE60151234567T"]) {
      expect(parseReceiptNumber(text), text).toBeNull();
    }
  });

  it("carries on after the last number used, keeping width and letters", () => {
    const series = seriesAfter("FE6015T")!;
    expect(series).toEqual({ prefix: "FE", nextNumber: 6016, width: 4, suffix: "T" });
    expect(formatReceiptNumber(series)).toBe("FE6016T");
    expect(formatReceiptNumber(seriesAfter("FET-0099")!)).toBe("FET-0100");
    expect(formatReceiptNumber(seriesAfter("FE9999T")!)).toBe("FE10000T");
    expect(seriesAfter("nonsense")).toBeNull();
  });
});

describe("accreditationBody", () => {
  it("names the professional body, as the old receipts did", () => {
    expect(accreditationBody("apcpful")).toBe("APCP (Association for Professional Counselling and Psychotherapy)");
    expect(accreditationBody("IACP pre")).toBe("IACP (Irish Association for Counselling and Psychotherapy)");
    expect(accreditationBody("psiful")).toBe("PSI (Psychological Society of Ireland)");
  });

  it("shows an unknown body as its code, and nothing without one", () => {
    expect(accreditationBody("acpcful")).toBe("ACPC");
    expect(accreditationBody(null)).toBeNull();
    expect(accreditationBody("")).toBeNull();
    expect(accreditationBody("yes")).toBeNull();
  });
});

describe("sessionDateLabel", () => {
  it("writes the Dublin date and time the Irish way", () => {
    expect(sessionDateLabel("2026-12-10T19:00:00Z")).toBe("10 December 2026, 19:00");
    expect(sessionDateLabel("2026-06-01T08:05:00Z")).toBe("1 June 2026, 09:05");
    expect(sessionDateLabel("2026-12-10T19:00:00+0000")).toBe("10 December 2026, 19:00");
  });
});

describe("validAmount", () => {
  it("takes euros with at most two decimals, above 0, up to the cap", () => {
    expect(validAmount(78)).toBe(78);
    expect(validAmount(80.5)).toBe(80.5);
    expect(validAmount(0.1 + 0.2)).toBe(0.3);
    expect(validAmount(MAX_AMOUNT)).toBe(MAX_AMOUNT);
  });

  it("refuses the rest", () => {
    for (const value of [0, -5, 78.123, MAX_AMOUNT + 0.01, Number.NaN, Infinity, "78", null]) {
      expect(validAmount(value), String(value)).toBeNull();
    }
  });
});

describe("receiptDraft", () => {
  const body = "APCP (Association for Professional Counselling and Psychotherapy)";

  it("drafts a ready session with its own amount", () => {
    const result = receiptDraft(row(), 78, body);
    expect(result).toEqual({
      ok: true,
      draft: {
        appointmentId: 5001,
        clientName: "Sam Sample",
        clientEmail: "sam@example.com",
        description: "Individual Session with Therapist A",
        amount: 78,
        therapistName: "Therapist A",
        accreditation: body,
        sessionStart: "2026-12-10T19:00:00+0000",
        amountSource: "bundle_order",
      },
    });
  });

  it("marks an amount staff changed as theirs", () => {
    const result = receiptDraft(row(), 85, body);
    expect(result.ok && result.draft).toMatchObject({ amount: 85, amountSource: "staff" });
  });

  it("needs the amount confirmed for To check sessions", () => {
    expect(receiptDraft(row({ status: "check" }), null, body)).toEqual({ ok: false, reason: "Check the amount, then type it in." });
    expect(receiptDraft(row({ status: "check", amount: 0 }), 0, body).ok).toBe(false);
    expect(receiptDraft(row({ status: "check", amount: null }), 95, body)).toMatchObject({
      ok: true,
      draft: { amount: 95, amountSource: "staff" },
    });
  });

  it("refuses sessions that don't get a receipt", () => {
    for (const status of ["unpaid", "free", "insurer"] as const) {
      const result = receiptDraft(row({ status }), 78, body);
      expect(result.ok, status).toBe(false);
    }
    expect(receiptDraft(row({ status: "unpaid" }), 78, body)).toMatchObject({ reason: expect.stringContaining("Acuity") });
  });

  it("refuses missing client details and silly amounts", () => {
    expect(receiptDraft(row({ email: "not an email" }), 78, body).ok).toBe(false);
    expect(receiptDraft(row({ firstName: " ", lastName: "" }), 78, body).ok).toBe(false);
    expect(receiptDraft(row({ therapist: "" }), 78, body).ok).toBe(false);
    expect(receiptDraft(row(), 78.555, body).ok).toBe(false);
    expect(receiptDraft(row(), MAX_AMOUNT + 1, body).ok).toBe(false);
    expect(receiptDraft(row({ amount: null }), null, body)).toEqual({ ok: false, reason: "No amount." });
  });

  it("keeps a receipt without accreditation, with none to show", () => {
    expect(receiptDraft(row({ accreditation: null }), 78, null)).toMatchObject({ ok: true, draft: { accreditation: null } });
  });
});

describe("pdfSafeText", () => {
  it("keeps Irish names, fadas and the euro sign", () => {
    expect(pdfSafeText("Siobhán Ó Briain, €78.00")).toBe("Siobhán Ó Briain, €78.00");
  });

  it("simplifies or replaces what the PDF fonts can't draw", () => {
    expect(pdfSafeText("Łukasz Dąbrowski")).toBe("Lukasz Dabrowski");
    expect(pdfSafeText("Zoë 李")).toBe("Zoë ?");
    expect(pdfSafeText("line\nbreak\ttab")).toBe("line break tab");
  });
});

describe("wrapText", () => {
  const measure = (s: string) => s.length;

  it("breaks between words to fit the width", () => {
    expect(wrapText("one two three four", 9, measure)).toEqual(["one two", "three", "four"]);
  });

  it("splits a word longer than the line", () => {
    expect(wrapText("abcdefghij", 4, measure)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("always gives at least one line", () => {
    expect(wrapText("", 10, measure)).toEqual([""]);
  });
});

describe("the receipt email", () => {
  it("names the number and session date in the subject", () => {
    expect(receiptSubject(receipt)).toBe("Your therapy receipt FE6016T (10 December 2026, 19:00)");
  });

  it("lists the receipt in plain text, without em dashes", () => {
    const text = receiptEmailText(receipt);
    expect(text).toContain("Receipt number: FE6016T");
    expect(text).toContain("Amount: €78.00");
    expect(text).toContain("Accreditation: APCP (Association for Professional Counselling and Psychotherapy)");
    expect(text).toContain("This receipt can be used to claim from your health insurance provider.");
    expect(text).not.toContain("—");
  });

  it("leaves out the accreditation line when there's none", () => {
    expect(receiptEmailText({ ...receipt, accreditation: null })).not.toContain("Accreditation");
  });

  it("escapes what it shows in HTML", () => {
    const html = receiptEmailHtml(receipt);
    expect(html).toContain("Dear Sam &lt;Sample&gt;,");
    expect(html).not.toContain("<Sample>");
    expect(html).not.toContain("—");
  });

  it("names the PDF after the number and client", () => {
    expect(receiptFileName({ receiptNumber: "FE6016T", clientName: "Siobhán Ó Briain-Łukasz" })).toBe(
      "FE6016T_Siobhan_O_Briain_Lukasz.pdf",
    );
    expect(receiptFileName({ receiptNumber: "FE6016T", clientName: "李" })).toBe("FE6016T.pdf");
  });
});

describe("bytesToBase64", () => {
  it("encodes bytes, including large ones", () => {
    expect(bytesToBase64(new TextEncoder().encode("%PDF-1.7"))).toBe("JVBERi0xLjc=");
    const big = new Uint8Array(100_000).fill(65);
    expect(atob(bytesToBase64(big)).length).toBe(100_000);
  });
});
