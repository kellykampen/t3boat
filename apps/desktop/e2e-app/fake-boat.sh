#!/usr/bin/env bash
# A stand-in for the Boat CLI (~/.ascii/bin/boat) for the real-app E2E: a signed-in account with
# one sandbox, stopped until resumed (`$HOME/sandbox-state`). It logs every call; anything else
# that would change a sandbox fails.
echo "$*" >> "$HOME/boat-calls.log"
# The app puts global flags (--json, --no-update) before the command.
while [ "${1:-}" != "${1#--}" ]; do shift; done
state="$(cat "$HOME/sandbox-state" 2>/dev/null || echo stopped)"
if [ "$state" = running ]; then stopped=null; else stopped='"2026-11-30T06:01:51Z"'; fi
case "${1:-}" in
  status) echo '{"account":{"identifier":"e2e@t3boat.test","signedIn":true,"plan":"pro"}}' ;;
  list) echo "{\"sandboxes\":[{\"id\":\"bx_e2e00001\",\"state\":\"$state\",\"stoppedAt\":$stopped,\"archiveAfter\":null,\"ttlSeconds\":null}]}" ;;
  info) echo "{\"sandbox\":{\"id\":\"bx_e2e00001\",\"state\":\"$state\",\"stoppedAt\":$stopped,\"archiveAfter\":null,\"ttlSeconds\":null}}" ;;
  usage) echo '{"billingMultiplier":1,"dollars":0.12,"running":false,"sandboxId":"bx_e2e00001","sandboxType":"default","seconds":12000,"secondsPerDollar":100000}' ;;
  limits) echo '{"starts":{"day":{"used":1,"limit":50}}}' ;;
  snapshots) echo '{"named":[],"snapshots":[]}' ;;
  # A wake: the sandbox runs from now on, and the fake machine answers.
  resume) echo running > "$HOME/sandbox-state"; echo '{"id":"bx_e2e00001","state":"running"}' ;;
  *) echo "fake boat: ${1:-} is not part of this test" >&2; exit 1 ;;
esac
