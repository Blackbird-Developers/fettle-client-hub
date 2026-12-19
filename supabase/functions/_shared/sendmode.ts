// Sendmode (Classic, v2 REST API) calls: send one text and read the credit
// balance. Docs: https://developers.sendmode.com/restdocs
//
// The access key (SENDMODE_ACCESS_KEY) is made in the Sendmode portal and set
// as a Supabase secret by Fettle. It goes in the Authorization header for
// sends; the credits call takes it as access_key in the query string, as
// Sendmode's docs show. Nothing here logs the key, the number or the text.

import { type SendmodeResult, parseSendResponse } from "../review-sms/logic.ts";

const SENDMODE_BASE = "https://rest.sendmode.com/v2";
const TIMEOUT_MS = 15_000;

export interface SendmodeMessage {
  /** In international form without the plus, as Fettle's Sendmode account takes it: 353871234567. */
  to: string;
  text: string;
  senderId: string;
  /** Our reference, which comes back as CustomerID in the delivery report. */
  customerId: string;
}

export async function sendSms(accessKey: string, message: SendmodeMessage): Promise<SendmodeResult> {
  const body = new URLSearchParams({
    message: JSON.stringify({
      messagetext: message.text,
      senderid: message.senderId,
      recipients: [message.to],
      customerid: message.customerId,
    }),
  });
  try {
    const response = await fetch(`${SENDMODE_BASE}/send`, {
      method: "POST",
      headers: { Authorization: accessKey, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await response.json().catch(() => null);
    return parseSendResponse(response.status, data);
  } catch {
    return { ok: false, error: "network" };
  }
}

/** The account's credit balance, or null when Sendmode didn't answer. */
export async function creditBalance(accessKey: string): Promise<number | null> {
  try {
    const response = await fetch(`${SENDMODE_BASE}/credits?${new URLSearchParams({ access_key: accessKey })}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const data = await response.json().catch(() => null);
    const balance = Number(data?.balance);
    return data?.status === "OK" && Number.isFinite(balance) ? balance : null;
  } catch {
    return null;
  }
}
