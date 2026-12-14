// The password reset email (send-password-reset). Kept apart from index.ts so
// the admin Email page can show it with sample data (src/lib/hubEmails.ts).
// Pure: no Deno or network imports.

export interface PasswordResetEmailInput {
  /** Supabase's one-time recovery link. */
  resetLink: string;
  /** The footer's year; defaults to this year. */
  year?: number;
}

export function passwordResetEmail(input: PasswordResetEmailInput): { subject: string; html: string } {
  const { resetLink } = input;
  const year = input.year ?? new Date().getFullYear();
  return {
    subject: "Reset Your Password - Fettle",
    html: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f8f5f0;">
  <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
    <!-- Header -->
    <div style="text-align: center; margin-bottom: 32px;">
      <h1 style="color: #c67c4e; font-size: 28px; margin: 0; font-weight: 600;">fettle<span style="font-size: 14px; color: #666;">.ie</span></h1>
      <p style="color: #666; margin: 8px 0 0 0; font-size: 14px;">Your therapy journey starts here</p>
    </div>

    <!-- Main Card -->
    <div style="background: white; border-radius: 16px; padding: 32px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);">
      <!-- Lock Icon -->
      <div style="text-align: center; margin-bottom: 24px;">
        <div style="width: 64px; height: 64px; background: #fff3e0; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;">
          <span style="font-size: 32px;">🔐</span>
        </div>
      </div>

      <h2 style="color: #1a1a1a; font-size: 24px; text-align: center; margin: 0 0 8px 0;">Reset Your Password</h2>
      <p style="color: #666; text-align: center; margin: 0 0 32px 0;">We received a request to reset your password.</p>

      <!-- Reset Button -->
      <div style="text-align: center; margin-bottom: 24px;">
        <a href="${resetLink}" style="display: inline-block; background: #c67c4e; color: white; text-decoration: none; padding: 14px 40px; border-radius: 8px; font-weight: 600; font-size: 16px;">Reset Password</a>
      </div>

      <!-- Info Box -->
      <div style="background: #faf8f5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
        <p style="color: #666; font-size: 14px; margin: 0;">
          <strong>Link expires in 1 hour.</strong><br>
          If you didn't request this, you can safely ignore this email.
        </p>
      </div>

      <!-- Alternative Link -->
      <div style="text-align: center; padding-top: 24px; border-top: 1px solid #e0e0e0;">
        <p style="color: #999; font-size: 12px; margin: 0 0 8px 0;">
          Having trouble with the button? Copy and paste this link:
        </p>
        <p style="color: #c67c4e; font-size: 12px; margin: 0; word-break: break-all;">
          ${resetLink}
        </p>
      </div>
    </div>

    <!-- Footer -->
    <div style="text-align: center; margin-top: 32px;">
      <p style="color: #999; font-size: 12px; margin: 0;">
        © ${year} Fettle Therapy. All rights reserved.
      </p>
    </div>
  </div>
</body>
</html>
    `,
  };
}
