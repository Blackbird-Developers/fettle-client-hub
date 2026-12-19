# Edge function auth

Every edge function runs with `verify_jwt = false` (see `supabase/config.toml`), so the Supabase gateway lets every request through. Each function checks its own caller. The anon key ships inside the website and the MyFettle app, so treat it as public: a function that accepts it is open to anyone.

The shared checks are in `supabase/functions/_shared/auth.ts`:

| Check | Meaning |
|---|---|
| **User JWT** | `Authorization: Bearer <access token>` of a signed-in user (`getCaller`). The anon key and the service-role key don't count. |
| **Owner** | User JWT, and the record belongs to that user: the Acuity appointment's email is the JWT email, or the PaymentIntent's `userId` is the JWT user. |
| **Admin** | User JWT with the `admin` role (`has_role`). |
| **Therapist** | User JWT whose account an admin has linked to an Acuity calendar (`therapist_accounts`). Sees only that calendar. |
| **Service role** | `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`. Only our own functions have it (`isServiceRoleRequest`). |
| **Cron secret** | `x-cron-secret: <REMINDER_CRON_SECRET>`, sent by the GitHub Actions schedules (`hasCronSecret`). |
| **Signature** | The caller's own webhook signature (Stripe, Resend/Svix) or a signed link token. |
| **Public** | Anyone with the anon key. Only for data that is public anyway. |

Functions the app calls also check `x-app-version` (`_shared/appVersion.ts`). The website never sends that header, so it is never blocked.

## Functions

| Function | Who may call it | Notes |
|---|---|---|
| `acuity` `get-appointment-types`, `get-calendars`, `get-availability`, `get-times` | Public | Session types, therapists and free times. The same data is on fettle.ie. |
| `acuity` `get-appointments` | User JWT | Only the caller's own appointments. The `email` query parameter is ignored. |
| `acuity` `cancel-appointment` | Owner | Only before the start time. No refund. Clients normally use `cancel-session-with-refund`. |
| `acuity` `reschedule` | Owner | Only before the start time. |
| `acuity` `book-appointment` | Nobody (410) | Retired. It booked into Acuity with no payment, and nothing called it. |
| `book-with-credit` | User JWT | Credit and price are checked on the server. |
| `book-with-package` | User JWT | The bundle must be the caller's own. |
| `cancel-session-with-refund` | Owner | Only before the start time. The `clientEmail` body field is ignored; it used to be trusted. |
| `confirm-package-payment` | Owner (PI `userId`) or Service role | Service role is the `stripe-webhook` backstop. The bare anon key is no longer accepted. |
| `confirm-payment-and-book` | Owner (PI `userId`, or the email on PIs created before `userId` was stamped) or Service role | Service role is the `stripe-webhook` backstop. |
| `create-package-payment-intent` | User JWT | Stamps `userId` on the PI. |
| `create-payment-intent` | User JWT | Stamps `userId` on the PI. Used to be public. |
| `delete-user-account`, `export-user-data` | User JWT | The caller's own account only. |
| `get-payment-history` | User JWT | Stripe payments for the caller's email. |
| `pay-session` | Owner | `create` and `use-credit` check the appointment. `confirm` checks the PI's email. |
| `redeem-package-code` | User JWT | The certificate must have been bought with the caller's email, or be unclaimed. |
| `submit-therapist-review` | Owner | Checks the appointment against Acuity. |
| `sync-acuity-appointments` | User JWT (own account only) or Service role / Cron secret (anyone) | Used to be public, with a client-chosen email. |
| `sync-acuity-packages` | User JWT (own account only) or Service role / Cron secret (anyone) | Used to be public, with a client-chosen email. |
| `unpaid-sessions` | User JWT | The caller's own sessions only. |
| `user-roles` | Admin | |
| `admin-therapist-access` | Admin | Links a hub account to an Acuity calendar for the therapist area. Can create the account and send its password set-up email. |
| `admin-changes` | Admin | Admin > Changes: reads and adds to the change log (`site_changes`) and sends daily totals (new clients, bookings, free calls, booking forms, net revenue, ad spend). No client data. |
| `admin-hub-emails` | Admin | Brings Resend's last 30 days of sent hub emails into `hub_email_sends` for Admin > Email, and says which emails' on/off settings are on (true or false only). Stores no addresses or subjects. |
| `email-delivery-check` | Cron secret or Service role, or Admin | The daily email delivery check for Admin > Email > Delivery check: were the hub's emails delivered, did the email jobs run, does Resend take a test email. Reads counts only; writes only `email_delivery_checks`. |
| `therapist-portal` | Therapist | User JWT whose account is linked to an Acuity calendar in `therapist_accounts`. Only that calendar's bookings, client names and form answers. Never client email addresses or phone numbers, which stay with the care team. Writes (attendance, notes for the care team) first check the booking is on that calendar; attendance can set the booking's Acuity label. |
| `admin-analytics`, `admin-clinical`, `admin-customer-insights`, `admin-leads`, `admin-metrics` | Admin | |
| `admin-klaviyo` | Admin | Reads flow and campaign totals from Klaviyo. Read-only, no profile data. |
| `chat-suggest-reply` | Admin | Sends chat text to Anthropic. Off unless `CHAT_AI_LIVE` is `true`. |
| `admin-bundles`, `sales-tasks` | Admin or Cron secret | |
| `acuity-appointments-mirror`, `klaviyo-sync`, `portal-adoption-emails`, `unpaid-session-reminders` | Cron secret | |
| `session-reminders` | Cron secret or Service role | App reminders before sessions. Its old inactivity email was replaced by `checkin-emails`. Used to be public. |
| `send-monthly-credit-summary` | Cron secret or Service role | Emails every bundle holder. Used to be public. See "Before deploying". |
| `send-booking-confirmation`, `send-credit-used-confirmation`, `send-credits-depleted`, `send-package-confirmation` | Service role | Called by other functions. They used to be open email relays. |
| `stripe-webhook` | Signature (Stripe) | Calls the confirm functions with the service-role key. |
| `resend-webhook` | Signature (Svix, `RESEND_WEBHOOK_SECRET`) | |
| `acuity-bundle-webhook` | Signature (Acuity, `X-Acuity-Signature` keyed with `ACUITY_API_KEY`), or Cron secret / Service role for `status`, `register` and `check` | Acuity calls it for every new booking. Emails bundle holders when a booking leaves their bundle at 2, 1 or 0 sessions. Off unless `BUNDLE_EMAILS_LIVE` is `true`. |
| `email-unsubscribe` | Signature (signed link token) | Opened by people who aren't signed in. |
| `checkin-emails` | Cron secret or Service role | Emails clients a week after a session with nothing booked since (the day-7 check-in), and holds 1 in 5 out. Off unless `CHECKIN_EMAILS_LIVE` is `true`. |
| `first-session-emails` | Cron secret or Service role | Emails new clients their therapist's next free times soon after their first session, when nothing is booked since, and holds 1 in 5 out. Off unless `FIRST_SESSION_EMAILS_LIVE` is `true`. |
| `checkin-response` | Token (random, one per check-in email) | Opened by people who aren't signed in. Can only set the choice and reason of its own check-in. |
| `review-sms` | Cron secret or Service role | Texts clients through Sendmode the day after their third paid session, asking for a Trustpilot review, once per client. Off unless `REVIEW_SMS_LIVE` is `true`. |
| `sendmode-delivery` | Secret in the URL (`SENDMODE_CALLBACK_SECRET`) | Sendmode's delivery reports for those texts. Sendmode signs nothing, so the secret is the check. Never reads the phone number in the report. |
| `sms-optout` | Token (random, one per text) | Opened by people who aren't signed in. Can only opt out the number its own text went to. |
| `admin-review-sms` | Admin | Admin > Reviews: whether the texts are live, what's set up (true or false only), the Sendmode credit balance, and the texts' dates and statuses. No numbers or keys. |
| `send-password-reset` | Public | It has to work for people who aren't signed in. GoTrue only accepts a `redirectTo` that is on the Auth redirect allow-list. |
| `chat-reply-emails` | Cron secret or Service role | Run every 5 minutes by the chat-reply-emails workflow. Emails visitors staff replies they haven't seen. See `LIVE_CHAT.md`. |
| `chat-visitor` | Public (fettle.ie origins only) | The live chat widget. A conversation can only be read or written with the secret created for it; rate-limited per IP and per conversation. See `LIVE_CHAT.md`. |

Removed: `create-session-payment`, `create-package-payment`, `verify-payment-and-book` and `verify-package-payment`. These were the old Stripe Checkout redirect flow, and nothing called them any more.

## Database

- `user_packages`: users can only read their own rows. The policies that let users insert rows and change `remaining_sessions` are dropped by migration `20261104090000`. Only the functions write this table, using the service-role key.
- **Open issue:** users can insert their own `user_achievements` rows (`useAchievements.ts` awards milestones from the browser), and those rows unlock the FETTLELOYALTY discounts in `create-payment-intent`. Awarding should move to the server.
- Referral functions: `qualify_referral`, `redeem_referral_credit`, `referral_available_balance`, `ensure_referral_code` and `link_referral` take a user id and were executable by anyone (Postgres grants EXECUTE to PUBLIC by default). Migration `20261104092000` limits them to the service role. Users keep `get_referral_overview()`, which uses `auth.uid()`.
- Push (`20261104091000`): `device_tokens` can be read and deleted by its owner, and written only through `register_device_token` / `unregister_device_token`, which use `auth.uid()`. `push_sends` is service role only.

## Before deploying

1. Run the new migrations: `20261104090000` (user_packages), `20261104091000` (push) and `20261104092000` (referral functions).
2. Redeploy every changed function, including `stripe-webhook`. The confirm functions no longer accept the anon key from an old webhook build.
3. Delete the removed functions from the project: `supabase functions delete create-session-payment create-package-payment verify-payment-and-book verify-package-payment`. (`stripe-cancel` and `stripe-capture`, removed from the repo in `2799d17`, were deleted from live on 5 Nov 2026.)
4. Run `select * from cron.job;`. If a job calls `trigger_monthly_credit_summary()`, it posts without auth and will now get a 401. Move that schedule to a GitHub Actions workflow that sends `x-cron-secret`, like `unpaid-session-reminders.yml`.
5. Optional: `MIN_APP_VERSION` makes app builds older than that version show their "please update" screen.
