#!/usr/bin/env bash
# Calls one edge function for the single-call workflows (unpaid-session-reminders,
# portal-adoption-emails, chat-reply-emails, sales-tasks, klaviyo-sync,
# session-push-reminders) and prints a summary that is safe for a public log.
#
# PRIVACY: the repo is public, so anyone can read these logs. Some responses
# list clients (masked emails, appointment ids, prices), so the response body
# is never printed. Only the HTTP status, numbers, true/false values, the
# length of each list and a short error message reach the log, and anything
# shaped like an email address is blanked out of that message.
#
# Fails the step on any status other than 200, on a body that isn't a JSON
# object, and on a 200 that carries an "error": for example the unpaid
# reminders' mass-send fuse (recipient_count_exceeds_fuse), which sends
# nothing but answers 200.
#
# Env: FUNCTION_URL and CRON_SECRET (required), BODY (JSON, default {}),
# MAX_SECONDS (optional time limit for the call).
set -euo pipefail

: "${FUNCTION_URL:?FUNCTION_URL must be set}"
: "${CRON_SECRET:?CRON_SECRET must be set}"
body=${BODY:-'{}'}

# Short text only, with anything shaped like an email address blanked out.
JQ_DEFS='
def clean: gsub("[^\\s@\"<>()]+@[^\\s@\"<>()]+"; "[email]") | .[0:200];
def countable: type == "number" or type == "boolean";
def safe_key: test("@") | not;
def summary:
  with_entries(
    select(.key | safe_key)
    | if (.value | countable) then .
      elif (.value | type) == "array" then .value |= length
      elif (.value | type) == "object" then
        .value |= with_entries(select((.key | safe_key) and (.value | countable)))
        | select(.value != {})
      elif (.value | type) == "string" and (.key == "error" or .key == "reason" or .key == "message") then
        .value |= clean
      else empty end
  );
'

out=$(mktemp)
trap 'rm -f "$out"' EXIT

args=(-sS -o "$out" -w '%{http_code}' -X POST
  -H "x-cron-secret: $CRON_SECRET"
  -H "Content-Type: application/json"
  --data-binary "$body")
if [ -n "${MAX_SECONDS:-}" ]; then args+=(--max-time "$MAX_SECONDS"); fi

if ! status=$(curl "${args[@]}" "$FUNCTION_URL"); then
  echo "::error::No response from the function"
  exit 1
fi

if ! jq -e 'type == "object"' "$out" >/dev/null 2>&1; then
  echo "::error::HTTP $status, and the body isn't a JSON object ($(wc -c <"$out" | tr -d ' ') bytes, not shown)"
  exit 1
fi

echo "HTTP $status. Response summary (lists shown as counts):"
jq -c "$JQ_DEFS summary" "$out"

error=$(jq -r "$JQ_DEFS"'
  if (.error // null) == null then ""
  elif (.error | type) == "string" then .error | clean
  else "error (not text, not shown)" end' "$out")

if [ "$status" != "200" ]; then
  echo "::error::HTTP $status${error:+: $error}"
  exit 1
fi
if [ -n "$error" ]; then
  echo "::error::The function answered 200 but reported an error: $error"
  exit 1
fi
