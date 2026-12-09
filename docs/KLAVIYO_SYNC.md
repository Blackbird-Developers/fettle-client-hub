# Klaviyo sync

The hub keeps Klaviyo up to date about every client. Klaviyo decides who gets
which email and when.

- Function: `supabase/functions/klaviyo-sync` (rules in `logic.ts`, tested)
- Tables: `klaviyo_sync_state`, `klaviyo_events` (migration `20261209120000_klaviyo_sync.sql`)
- Trigger: `.github/workflows/klaviyo-sync.yml`, hourly, **switched off**
- Status: **not deployed, nothing live.** Art signs off before any of it is switched on.

## How it works

1. The function builds each client's current details from the Acuity copy
   (`acuity_appointments`), the Bundles snapshot (`admin_snapshots`), hub
   accounts, unsubscribes and the Not continuing outcomes.
2. It compares them with what Klaviyo was last sent (`klaviyo_sync_state`).
3. For each client whose details changed it sends the profile, plus an event
   for anything that happened. Nothing changed means nothing is sent.
4. Klaviyo flows start on an event (or on the bundle expiry date), wait, and
   check the profile before each email.

It has no schedule of its own to keep: it follows the hourly refresh of the
Acuity copy, which is when the hub's picture changes, and it settles by
itself. Missing a run loses nothing; the next one sends whatever is different.

The first time a client is seen, only the profile is sent. History never
starts a flow.

## Profile properties (every client with an email)

| Property | Meaning |
|---|---|
| `hub_sessions_completed` | Number of sessions completed |
| `hub_last_session_date` | Date of the last one |
| `hub_therapist_first_name` | Therapist at the last session |
| `hub_service` | individual, couples, youth or assessment |
| `hub_next_session_booked` | true or false |
| `hub_next_session_date` | Date of the next one, if booked |
| `hub_has_portal_account` | true or false |
| `hub_bundle_sessions_left` | Unused sessions across bundles still in date |
| `hub_bundle_name`, `hub_bundle_expires_on` | The bundle expiring soonest |
| `hub_not_continuing` | Staff marked the client Not continuing |
| `hub_unsubscribed` | Unsubscribed, bounced or complained in the hub |
| `hub_stage` | enquiry, first_booked, first_done, active, lapsed or churned (see Gap flows) |
| `hub_intro_call_date` | Date of the latest free call (Let's Talk or Introduction Chat) in the last 180 days |
| `hub_signup_url` | Sign-up link with the email filled in (empty once they have an account) |
| `hub_book_url` | Link to book |

Nothing else leaves the hub: no notes, no reason for therapy, no payments.

## Events

| Event | Sent when | Starts |
|---|---|---|
| Hub Session Completed | A session takes place | Next session flow, portal account flow |
| Hub Session Booked | A client with nothing booked now has a session booked | Results |
| Hub Portal Account Created | A hub account now exists for the email | Results |
| Hub Bundle Used Up | The last session of an in-date bundle is used | "What next?" email |
| Hub Intro Call Missed | A free call gets the No Show label | Plan 4 Missed free call |
| Hub Quoted | An appointment gets the Quoted label | Plan 4 Quote follow-up |

Each carries `sessions_completed`, `next_session_booked`,
`has_portal_account` and `bundle_sessions_left`. The names are new on purpose:
none of Fettle's existing Klaviyo flows listen to them.

No events are sent for clients who are unsubscribed or Not continuing.

## How the three flows use it (built in Klaviyo, not here)

- **Next session not booked.** Trigger: Hub Session Completed. Flow filter:
  `hub_next_session_booked` is false, `hub_not_continuing` is false. Split on
  `sessions_completed` (1 to 2, 3 to 5, 6 or more). Wait 7 days, email, wait,
  email. Klaviyo rechecks the filter before every email, so booking ends it.
- **Bundle expiring.** Trigger: the date `hub_bundle_expires_on`, 30 days
  before. Filter: `hub_bundle_sessions_left` greater than 0. Emails at 30, 14
  and 5 days. Hub Bundle Used Up triggers the "What next?" email.
- **Portal account.** Trigger: Hub Session Completed. Filter:
  `hub_has_portal_account` is false. Wait 2 days, email, 7 days, email, 14
  days, email.

Gaps between emails across flows: Klaviyo's Smart Sending, set to 5 days.

## Plan 4: enquiries (beside Ben's Plans 1 to 3)

Art's scope (9 Dec 2026): Klaviyo only adds what's missing. Ben's plan covers
clients after a paid session (Plan 1 next session, Plan 2 bundle expiry,
Plan 3 portal account). Nothing follows up people who had a free call but
haven't booked. Plan 4 fills that gap, with the same house rules (weekdays
10:00 Dublin, never to unsubscribed or Not continuing clients, a clear last
email, Smart Sending):

| Flow | Starts on | Built |
|---|---|---|
| Plan 4 \| Enquiry follow-up | Segment "Hub \| Stage: enquiry" (`hub_stage` = enquiry). Day 1, day 7 (last) | In Klaviyo, draft |
| Plan 4 \| Missed free call | Hub Intro Call Missed. Next weekday 10:00 | `scripts/klaviyo/create-gap-event-flows.mjs` |
| Plan 4 \| Quote follow-up | Hub Quoted. 2 days later | same script |

What counts as what, the same as everywhere in the hub
(`admin-customer-insights/logic.ts`):

- **Sessions** are therapy, paid introductory calls (kind `intro`, a half
  session with a therapist) and assessments. `hub_sessions_completed` and Hub
  Session Completed use all three, so Klaviyo's count matches the hub's.
- **Free calls** are the 20-minute "Let's Talk" and "Fettle Introduction
  Chat" types. The hub files them as kind `excluded`. The sync reads the last
  180 days of them apart from sessions, only for Plan 4: they set
  `hub_intro_call_date`, make someone an `enquiry` (call booked, or held in
  the last 60 days, and no session yet) and send Hub Intro Call Missed.

Plans 1 and 3 need no `hub_stage` filter: a free call never sends Hub Session
Completed. Plan 4 adds Klaviyo profiles for people who only had a free call
in the last 180 days; check the `clients` count in a dry run against the
Klaviyo plan's profile limit before going live.

A segment-triggered flow only starts for people who join the segment after
it is switched live, so the first fill of profiles can't start one.

States saved before these fields existed have no `stage`, `intro_missed_id` or
`quoted_id`. They are treated as first sightings: no Plan 4 event is sent for
them, and their profile is re-sent once (the state differs), over a few runs
because of the 300 cap.

## Safety

- A dry run (counts only) unless `KLAVIYO_SYNC_LIVE` is exactly `true`.
- At most 300 profiles a run; the rest wait for the next run. Clients with an
  event go first.
- If the Acuity copy is empty or the Bundles snapshot is over a day old, the
  run sends nothing, so half a picture cannot look like change.
- A client is only remembered as sent after Klaviyo accepted the profile and
  its events. Klaviyo ignores an event it already has (`unique_id`).

## Checking who is already in Klaviyo

Run the workflow with mode `check` (or POST `{ "check": true }`). It only
reads: it counts how many of the hub's clients already have a Klaviyo profile
and how many would be new. Klaviyo bills by active profiles, so look at
`notInKlaviyo` before going live.

## Secrets (Supabase, Edge Functions)

| Secret | Meaning |
|---|---|
| `KLAVIYO_PRIVATE_KEY` | Klaviyo private API key with write access to profiles and events |
| `KLAVIYO_SYNC_LIVE` | Exactly `true` to send. Anything else is a dry run |
| `KLAVIYO_SYNC_MAX` | Optional. Profiles per run, can only lower the 300 cap |
| `KLAVIYO_READ_KEY` | Read-only Klaviyo key for the admin Klaviyo pages: read access to flows, campaigns, metrics and events. Without it `KLAVIYO_PRIVATE_KEY` is tried |
| `KLAVIYO_CONVERSION_METRIC_ID` | Optional. Metric counted as "booked after". Default: the metric named `Hub Session Booked` |

## Going live, in order

1. Apply the migration (`migration list`, `db push --dry-run`, then push).
2. Deploy: `npx supabase@latest functions deploy klaviyo-sync --project-ref gxeoillrmjezpehmcvrh --use-api`
3. Set `KLAVIYO_PRIVATE_KEY`. Leave `KLAVIYO_SYNC_LIVE` unset.
4. Run the workflow by hand. It answers with counts only. Check `clients`
   against the Progression page.
5. Send a sample to a team address: POST `{ "testEmail": "you@fettle.ie" }`.
   This creates the properties and the six events in Klaviyo so the flows
   can be built. Sample events carry `test: true`. Then run
   `KLAVIYO_PRIVATE_KEY=... node scripts/klaviyo/create-gap-event-flows.mjs`
   to create the two Plan 4 event flows as drafts.
6. Set `KLAVIYO_SYNC_LIVE=true` and run by hand until `waitingForNextRun` is
   0. This fills every profile and sends no events, so no flow can start.
7. Build the flows in Klaviyo as drafts. Art signs off.
8. Uncomment the schedule, switch the flows live. When the portal flow goes
   live, switch off the hub's own invitation (`PORTAL_EMAILS_LIVE`).

## Open questions for Art

- Consent: every client with an email gets a Klaviyo profile. Many never
  ticked a marketing box. The flows should only email people Fettle may email.
- Whether a session can take place after a bundle's expiry date if it was
  booked before it.

## Measuring

`klaviyo_events` records every event sent. A later change can show bookings,
accounts and bundle use after each flow in the admin area. Not built yet.

## Admin Klaviyo pages

Admin area, Klaviyo, with two pages: Flows and Campaigns. The `admin-klaviyo`
function (admin only) reads Klaviyo's own reports for a chosen period: sent,
opened, clicked, unsubscribed and booked after, per flow, per flow email and
per campaign. It is read-only and the tables are totals only.

"Booked after" is counted by the hub, not by Klaviyo (`?action=bookings`).
Klaviyo only learns about bookings once `klaviyo-sync` is live, and cannot
count the past. So the function reads who really opened or clicked each email
(Klaviyo's "Opened Email" and "Clicked Email" events, automatic opens left
out), matches them in memory to `acuity_appointments.datetime_created`, and
counts people who booked within 5 days. Each booking is credited to the last
email that person opened or clicked. Only counts are returned; nothing about
a person is stored or logged, and nothing is sent to Klaviyo. Opens are read
for periods up to 90 days; over 12 months only clicks count. The key needs
read access to events for this.

Klaviyo allows 2 report requests a minute and 225 a day, so the function
keeps each answer for 10 minutes and the page for 15.

Deploy: `npx supabase@latest functions deploy admin-klaviyo --project-ref gxeoillrmjezpehmcvrh --use-api`
