// admin-therapist-access logic: checks the admin's input and builds the
// set-up email for a therapist. Pure functions only (tested in logic.test.ts).

export interface LinkInput {
  email: string;
  calendarId: number;
  calendarName: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return EMAIL_RE.test(email) && email.length <= 320 ? email : null;
}

/** Checks the body of a link request. */
export function parseLinkInput(body: unknown): { ok: true; value: LinkInput } | { ok: false; error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const email = normaliseEmail(input.email);
  if (!email) return { ok: false, error: "Enter the therapist's email address." };
  const calendarId = Number(input.calendarId);
  if (!Number.isSafeInteger(calendarId) || calendarId <= 0) {
    return { ok: false, error: "Choose the therapist's Acuity calendar." };
  }
  const rawName = typeof input.calendarName === "string" ? input.calendarName.trim() : "";
  return { ok: true, value: { email, calendarId, calendarName: rawName ? rawName.slice(0, 200) : null } };
}

/** The UUID of the account to unlink. */
export function parseUnlinkInput(body: unknown): { ok: true; userId: string } | { ok: false; error: string } {
  const userId = (body as Record<string, unknown> | null)?.userId;
  if (typeof userId === "string" && /^[0-9a-f-]{36}$/i.test(userId)) return { ok: true, userId };
  return { ok: false, error: "Unknown therapist account." };
}

/** First and last name from an Acuity calendar name such as "Dr Sam Example". */
export function namesFromCalendar(calendarName: string | null): { first_name: string; last_name: string } | null {
  const words = (calendarName ?? "")
    .replace(/\(.*?\)/g, " ")
    .split(/\s+/)
    .filter((word) => word && !/^(dr\.?|mr\.?|mrs\.?|ms\.?|miss)$/i.test(word));
  if (words.length === 0) return null;
  return { first_name: words[0], last_name: words.slice(1).join(" ") };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

/** The email that lets a therapist set their password and sign in. */
export function buildSetupEmail(input: { firstName: string | null; link: string }): { subject: string; html: string } {
  const greeting = input.firstName ? `Hi ${escapeHtml(input.firstName)},` : "Hi,";
  const link = escapeHtml(input.link);
  return {
    subject: "Your Fettle therapist area is ready",
    html: `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8f5f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#1f2933;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
    <p style="margin:0 0 16px;font-size:16px;">${greeting}</p>
    <p style="margin:0 0 16px;font-size:16px;line-height:1.5;">
      You now have access to the Fettle therapist area. You can see your upcoming sessions,
      join calls and look at your clients' booking details in one place.
    </p>
    <p style="margin:0 0 24px;font-size:16px;line-height:1.5;">Set your password to sign in:</p>
    <p style="margin:0 0 24px;">
      <a href="${link}" style="display:inline-block;background:#c67c4e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px;">Set your password</a>
    </p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:#52606d;">
      After that, sign in at <a href="https://my.fettle.ie/login" style="color:#c67c4e;">my.fettle.ie</a> with this email address.
      The link works once and expires after a day. If it has expired, use "Forgot password" on the sign-in page.
    </p>
    <p style="margin:24px 0 0;font-size:14px;color:#52606d;">The Fettle care team</p>
  </div>
</body>
</html>`,
  };
}
