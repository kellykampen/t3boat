#!/usr/bin/env bash
# A stand-in for the Boat CLI (~/.ascii/bin/boat) for the real-app E2E: a signed-in account with
# one stopped sandbox. It logs every call; anything that would change a sandbox fails.
echo "$*" >> "$HOME/boat-calls.log"
# The app puts global flags (--json, --no-update) before the command.
while [ "${1:-}" != "${1#--}" ]; do shift; done
case "${1:-}" in
  status) echo '{"account":{"identifier":"e2e@t3boat.test","signedIn":true,"plan":"pro"}}' ;;
  list) echo '{"sandboxes":[{"id":"bx_e2e00001","state":"stopped","stoppedAt":"2026-11-30T06:01:51Z","archiveAfter":null,"ttlSeconds":null}]}' ;;
  info) echo '{"sandbox":{"id":"bx_e2e00001","state":"stopped","stoppedAt":"2026-11-30T06:01:51Z","archiveAfter":null,"ttlSeconds":null}}' ;;
  usage) echo '{"billingMultiplier":1,"dollars":0.12,"running":false,"sandboxId":"bx_e2e00001","sandboxType":"default","seconds":12000,"secondsPerDollar":100000}' ;;
  limits) echo '{"starts":{"day":{"used":1,"limit":50}}}' ;;
  snapshots) echo '{"named":[],"snapshots":[]}' ;;
  # A wake reaches this far; refused, so the test sees exactly one attempt and nothing runs.
  resume) echo "fake boat: resume refused by the test" >&2; exit 1 ;;
  *) echo "fake boat: ${1:-} is not part of this test" >&2; exit 1 ;;
esac
