// The "bundle running low" email: book-with-package sends it when a bundle
// booking leaves 1 or 2 credits. Kept apart from index.ts so the admin Email
// page can show it with sample data (src/lib/hubEmails.ts). Pure: no Deno or
// network imports.

export interface LowCreditEmailInput {
  firstName: string;
  packageName: string;
  remainingSessions: number;
  /** The footer's year; defaults to this year. */
  year?: number;
}

export function lowCreditEmail(input: LowCreditEmailInput): { subject: string; html: string } {
  const { firstName, packageName, remainingSessions } = input;
  const year = input.year ?? new Date().getFullYear();
  return {
    subject: `Only ${remainingSessions} Session${remainingSessions === 1 ? '' : 's'} Remaining in Your Package`,
    html: `
        <!DOCTYPE html>
        <html>
        <head>
          <style>
            body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
            .container { max-width: 600px; margin: 0 auto; padding: 20px; }
            .header { background: linear-gradient(135deg, #f59e0b, #d97706); color: white; padding: 30px; border-radius: 12px 12px 0 0; text-align: center; }
            .content { background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; }
            .alert-box { background: #fef3c7; border: 2px solid #f59e0b; border-radius: 12px; padding: 25px; margin: 20px 0; text-align: center; }
            .credit-number { font-size: 56px; font-weight: bold; color: #d97706; }
            .cta-button { display: inline-block; background: #10b981; color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; margin-top: 15px; }
            .footer { text-align: center; color: #6b7280; font-size: 14px; margin-top: 30px; }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <h1 style="margin: 0;">⚡ Low Credit Alert</h1>
            </div>
            <div class="content">
              <p>Hi ${firstName},</p>
              
              <div class="alert-box">
                <div class="credit-number">${remainingSessions}</div>
                <div style="font-size: 18px; color: #92400e; font-weight: 600;">
                  session${remainingSessions === 1 ? '' : 's'} remaining
                </div>
                <div style="margin-top: 10px; color: #78350f;">in your <strong>${packageName}</strong></div>
              </div>
              
              <p>To continue your therapy journey without interruption, consider purchasing a new package before you run out of credits.</p>
              
              <div style="text-align: center;">
                <a href="https://my.fettle.ie/dashboard" class="cta-button">View Packages</a>
              </div>
              
              <p style="margin-top: 25px;">Best regards,<br>The Fettle Team</p>
            </div>
            <div class="footer">
              <p>© ${year} Fettle. All rights reserved.</p>
            </div>
          </div>
        </body>
        </html>
      `,
  };
}
