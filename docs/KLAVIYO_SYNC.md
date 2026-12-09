# Klaviyo sync

The hub tells Klaviyo which client is due which email. Klaviyo sends it.

- Function: `supabase/functions/klaviyo-sync` (rules in `logic.ts`, tested)
- Table: `klaviyo_signals` (migration `20261209120000_klaviyo_signals.sql`)
- Schedule: `.github/workflows/klaviyo-sync.yml`, weekdays, **switched off**
- Status: **not deployed, nothing live.** Art signs off before any of it is switched on.

## How it works

1. Each weekday morning the workflow calls the function with the cron secret.
2. The function reads the Acuity copy (`acuity_appointments`), the Bundles
   snapshot (`admin_snapshots`), hub accounts, unsubscribes and the Not
   continuing outcomes.
3. `planSignals` picks at most one signal per client.
4. Each signal is recorded in `klaviyo_signals`, then sent to Klaviyo as an
   event. The event's `step` says which email to send.
5. In Klaviyo, one flow per event sends the email matching `step`
   (a conditional split on `step`, no time delays).

The hub decides every step, so the stop rules live in one tested place: a
client who books, uses their credits or creates an account simply gets no more
signals. Klaviyo never has to work out whether someone still qualifies.

## The signals

| Klaviyo event | `step` | Sent when |
|---|---|---|
| Fettle Next Session Not Booked | 1A, 1B, 1E | Sessions 1 to 2 completed, nothing booked: day 7, 14, 28 (three days later after session 1, behind the live first-session flow) |
| | 1C, 1D, 1E | Sessions 3 to 5: day 7, 14, 28 |
| | 1F | Session 6 or more: day 10, once |
| Fettle Bundle Expiring | 2A, 2B, 2C | Sessions left and 30 to 15, 14 to 6, 5 to 1 days to expiry |
| Fettle Bundle Completed | 2D | Two days after the last bundle session, nothing booked, no other credits |
| Fettle Portal Account Missing | 3A, 3B, 3C | No hub account: two days after a session, then 7 and 14 days after the previous one |

Event properties (what the emails can show): `step`, `track`,
`session_number`, `days_since_last_session`, `last_session_date`,
`therapist_first_name`, `service`, `has_bundle_credits`, `bundle_name`,
`sessions_left`, `expires_on`, `days_to_expiry`, `book_url`, `bundles_url`,
`referrals_url`, `signup_url`.

Profile properties, updated with every event: `hub_sessions_completed`,
`hub_next_session_booked`, `hub_has_portal_account`,
`hub_bundle_sessions_left`, `hub_last_session_date`.

Nothing else leaves the hub: no notes, no reason for therapy, no payments.

## Rules

- One signal per client per run. Bundle first, then next session, then portal.
- Five days at least between two signals to the same person.
- Each step is sent once (`dedupe_key` is unique; also Klaviyo's `unique_id`).
- Nobody in `email_suppressions`, nobody marked Not continuing.
- Portal steps wait 14 days after the hub's own invitation email.
- Bundle steps are skipped when the Bundles snapshot is more than a day old.
- At most 100 signals a run.

## Secrets (Supabase, Edge Functions)

| Secret | Meaning |
|---|---|
| `KLAVIYO_PRIVATE_KEY` | Klaviyo private API key with write access to events and profiles |
| `KLAVIYO_SYNC_LIVE` | Exactly `true` to send. Anything else is a dry run |
| `KLAVIYO_SYNC_SIGNALS` | Optional. `next_session,bundle,portal` to switch flows on one at a time |
| `KLAVIYO_SYNC_MAX` | Optional. Signals per run, can only lower the 100 cap |

## Going live, in order

1. Apply the migration (`migration list`, `db push --dry-run`, then push).
2. Deploy: `npx supabase@latest functions deploy klaviyo-sync --project-ref gxeoillrmjezpehmcvrh --use-api`
3. Set `KLAVIYO_PRIVATE_KEY`. Leave `KLAVIYO_SYNC_LIVE` unset.
4. Run the workflow by hand. It answers with counts only (a dry run). Check
   the numbers look sensible against the Progression and Bundles pages.
5. Send samples to a team address: POST `{ "testEmail": "you@fettle.ie" }`.
   This creates the four events in Klaviyo so the flows can be built and
   previewed. Samples carry `test: true`.
6. Build the flows in Klaviyo as drafts. Art signs off.
7. Decide about the backlog: on day one everyone already inside a window is
   due a step. Start with `KLAVIYO_SYNC_MAX=10` and one signal type.
8. Switch the Klaviyo flows live, set `KLAVIYO_SYNC_LIVE=true`, uncomment the
   schedule. When the portal flow goes live, switch off the hub's own
   invitation (`PORTAL_EMAILS_LIVE`).

## Open questions for Art

- Consent: these go to existing clients, many of whom never ticked a
  marketing box. The function does not filter on `user_consent` today.
- Whether a session can take place after a bundle's expiry date if it was
  booked before it. The emails say "book before".

## Measuring

`klaviyo_signals` records who was signalled and when. A later change can
compare that with `acuity_appointments` (booked within 14 days), the Bundles
snapshot and `profiles` to show results in the admin area. Not built yet.
