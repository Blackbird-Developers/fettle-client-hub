import { describe, expect, it } from "vitest";
import type { ReceiptRow } from "../../supabase/functions/admin-receipts/logic.ts";
import {
  type ReceiptsResponse,
  clientEmail,
  nextReceiptNumber,
  numberAfter,
  parseAmount,
  receiptNumbers,
  receiptToolCsv,
  receiptsKey,
  sessionDay,
  shiftDate,
  withSendResults,
} from "./adminReceipts";

// Sample data only.
function row(overrides: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    appointmentId: 5001,
    start: "2026-05-27T10:30:00+0100",
    date: "2026-05-27",
    time: "10:30",
    startSerial: 46169.4375,
    firstName: "Sam",
    lastName: "Sample",
    email: "sam@example.com",
    type: "Individual Therapy Session (50 min)",
    therapist: "Therapist A",
    calendarId: 111,
    kind: "therapy",
    accreditation: "IACP Accredited",
    amount: 80.5,
    listPrice: 95,
    source: "bundle_order",
    detail: null,
    status: "ready",
    warnings: [],
    ...overrides,
  };
}

// The receipt tool's own import, condensed: header names lower-cased with
// everything but letters and digits removed, then found by these rules, and
// Start Time read as a spreadsheet serial.
function readLikeReceiptTool(csv: string) {
  const lines = csv.split("\n").map((l) => l.trim()).filter(Boolean);
  const parse = (line: string) => {
    const cols: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = !inQ;
      else if (c === "," && !inQ) { cols.push(cur.trim()); cur = ""; }
      else cur += c;
    }
    cols.push(cur.trim());
    return cols;
  };
  const headers = parse(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const idx = {
    receipt: headers.findIndex((h) => h.includes("receiptnumber")),
    starttime: headers.findIndex((h) => h.includes("starttime")),
    firstname: headers.findIndex((h) => h.includes("firstname")),
    lastname: headers.findIndex((h) => h.includes("lastname")),
    email: headers.findIndex((h) => h === "email"),
    type: headers.findIndex((h) => h === "type"),
    calendar: headers.findIndex((h) => h === "calendar"),
    price: headers.findIndex((h) => h.includes("appointmentprice") || h.includes("price")),
    paid: headers.findIndex((h) => h === "paid"),
  };
  return lines.slice(1).map((line) => {
    const cols = parse(line);
    const serial = parseFloat(cols[idx.starttime]);
    const date = new Date(new Date(1899, 11, 30).getTime() + Math.floor(serial) * 86400000);
    const mins = Math.round((serial - Math.floor(serial)) * 1440);
    return {
      receipt: cols[idx.receipt],
      date: date.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" }),
      time: `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`,
      fn: cols[idx.firstname],
      ln: cols[idx.lastname],
      email: cols[idx.email],
      type: cols[idx.type],
      therapist: cols[idx.calendar],
      amount: parseFloat(cols[idx.price]),
      paid: cols[idx.paid].toLowerCase() === "yes",
    };
  });
}

describe("receipt numbers", () => {
  it("counts up from the first, keeping the prefix and zeros", () => {
    expect(receiptNumbers("FET-0998", 3)).toEqual(["FET-0998", "FET-0999", "FET-1000"]);
    expect(receiptNumbers("1043", 2)).toEqual(["1043", "1044"]);
    expect(nextReceiptNumber("FET-0998", 3)).toBe("FET-1001");
    expect(receiptNumbers("FE6015T", 2)).toEqual(["FE6015T", "FE6016T"]);
  });

  it("refuses a first number that doesn't end in digits", () => {
    expect(receiptNumbers("", 2)).toBeNull();
    expect(receiptNumbers("FET-", 2)).toBeNull();
  });
});

describe("parseAmount", () => {
  it.each([
    ["80.5", 80.5],
    ["€80.50", 80.5],
    ["80,50", 80.5],
    [" 95 ", 95],
  ])("reads %s", (text, amount) => {
    expect(parseAmount(text)).toBe(amount);
  });

  it.each(["", "abc", "80.555", "-5"])("refuses %s", (text) => {
    expect(parseAmount(text)).toBeNull();
  });
});

describe("shiftDate", () => {
  it("moves across month and year ends", () => {
    expect(shiftDate("2026-12-01", -1)).toBe("2026-11-30");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("finding a client", () => {
  it("tidies a full email address and refuses anything else", () => {
    expect(clientEmail("  Sam.Sample@Example.com ")).toBe("sam.sample@example.com");
    expect(clientEmail("sam@example")).toBeNull();
    expect(clientEmail("sam sample@example.com")).toBeNull();
    expect(clientEmail("")).toBeNull();
  });

  it("keeps a client's list apart from a day's", () => {
    expect(receiptsKey({ date: "2026-05-27" })).toEqual(["admin-receipts", "2026-05-27"]);
    expect(receiptsKey({ email: "sam@example.com" })).toEqual(["admin-receipts", "client", "sam@example.com"]);
  });

  it("shows the session's day with its year", () => {
    expect(sessionDay("2024-03-14")).toBe("Thu 14 Mar 2024");
  });
});

describe("receiptToolCsv", () => {
  it("is read back by the receipt tool exactly as intended", () => {
    const csv = receiptToolCsv([
      { row: row(), amount: 80.5, receiptNumber: "FET-1043" },
      {
        row: row({ appointmentId: 5002, firstName: "Alex, Jr", lastName: "O'Neill", startSerial: 46169.75, type: 'Couples "60"' }),
        amount: 109.99,
        receiptNumber: "FET-1044",
      },
    ]);
    expect(readLikeReceiptTool(csv)).toEqual([
      {
        receipt: "FET-1043",
        date: "27 May 2026",
        time: "10:30",
        fn: "Sam",
        ln: "Sample",
        email: "sam@example.com",
        type: "Individual Therapy Session (50 min)",
        therapist: "Therapist A",
        amount: 80.5,
        paid: true,
      },
      {
        receipt: "FET-1044",
        date: "27 May 2026",
        time: "18:00",
        fn: "Alex, Jr",
        ln: "O'Neill",
        email: "sam@example.com",
        type: 'Couples "60"',
        therapist: "Therapist A",
        amount: 109.99,
        paid: true,
      },
    ]);
  });
});

describe("numberAfter", () => {
  it("previews the next number in the series", () => {
    expect(numberAfter("FE6015T")).toBe("FE6016T");
    expect(numberAfter("fe0999t")).toBe("FE1000T");
    expect(numberAfter("FE")).toBeNull();
  });
});

describe("withSendResults", () => {
  const data = {
    date: "2026-05-27",
    rows: [row(), row({ appointmentId: 5002 }), row({ appointmentId: 5003 })],
    sending: {
      available: true,
      nextNumber: "FE6016T",
      issued: { "5003": { receiptNumber: "FE6001T", amount: 95, issuedAt: "x", sentAt: "x", sendCount: 1, lastError: null } },
    },
  } as unknown as ReceiptsResponse;

  it("shows sent and issued-but-unsent receipts until the page reloads", () => {
    const next = withSendResults(
      data,
      [
        { appointmentId: 5001, ok: true, receiptNumber: "FE6016T" },
        { appointmentId: 5002, ok: false, receiptNumber: "FE6017T", error: "not sent" },
        { appointmentId: 5003, ok: false, receiptNumber: "FE6001T", error: "Already has a receipt" },
      ],
      { 5001: 80.5, 5002: 95, 5003: 10 },
      "2026-05-28T09:00:00Z",
    );
    expect(next.sending!.issued["5001"]).toEqual({
      receiptNumber: "FE6016T",
      amount: 80.5,
      issuedAt: "2026-05-28T09:00:00Z",
      sentAt: "2026-05-28T09:00:00Z",
      sendCount: 1,
      lastError: null,
    });
    expect(next.sending!.issued["5002"]).toMatchObject({ receiptNumber: "FE6017T", sentAt: null, lastError: "not_sent" });
    expect(next.sending!.issued["5003"]).toEqual(data.sending!.issued["5003"]);
    expect(data.sending!.issued["5001"]).toBeUndefined();
  });

  it("leaves results without a number out", () => {
    const next = withSendResults(data, [{ appointmentId: 5001, ok: false, error: "No payment found." }], {}, "now");
    expect(next.sending!.issued["5001"]).toBeUndefined();
  });
});
