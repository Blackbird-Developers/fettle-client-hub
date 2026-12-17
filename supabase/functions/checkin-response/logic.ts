// Reads a /check-in page request for checkin-response. Pure: no Deno or
// network imports, so Vitest covers it and the hub page shares the rules.

import {
  type CheckinChoice,
  type StopReason,
  isCheckinChoice,
  isCheckinToken,
  isStopReason,
} from "../checkin-emails/logic.ts";

export interface CheckinResponse {
  token: string;
  choice: CheckinChoice;
  /** Only with "stop". */
  reason: StopReason | null;
}

/** The request body, or null when it isn't a valid choice from a check-in link. */
export function parseCheckinResponse(body: unknown): CheckinResponse | null {
  if (!body || typeof body !== "object") return null;
  const { t, c, reason } = body as { t?: unknown; c?: unknown; reason?: unknown };
  if (!isCheckinToken(t) || !isCheckinChoice(c)) return null;
  if (c !== "stop") return reason === undefined || reason === null ? { token: t, choice: c, reason: null } : null;
  // "stop" is recorded only with a reason: the page asks first, so a link
  // scanner opening the stop link records nothing.
  if (!isStopReason(reason)) return null;
  return { token: t, choice: c, reason };
}
