#!/usr/bin/env bash
# Remote only (CI on UbiCloud): runs the built app under Xvfb on a throwaway HOME with fake Boat
# and T3. Usage: run.sh <app-binary> <out-dir>. Needs tauri-driver, WebKitWebDriver, xvfb-run,
# dbus-run-session.
set -euo pipefail
app="$(realpath "$1")"; out="$(realpath -m "$2")"; here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"
home="$(mktemp -d)"
install -D -m 755 "$here/fake-boat.sh" "$home/.ascii/bin/boat"
install -D -m 755 "$here/fake-t3.sh" "$home/.t3/bin/t3"
install -D -m 600 "$here/state.json" "$home/.local/share/dev.t3boat.app/state.json"
# Its T3 descriptor and session as a previous wake left them: without them the app wakes the
# machine to prime T3 Code's connection, which this test must not do.
install -D -m 600 "$here/cache.json" "$home/.local/share/dev.t3boat.app/machines/bx_e2e00001/cache.json"
export HOME="$home" XDG_DATA_HOME="$home/.local/share" XDG_CONFIG_HOME="$home/.config" RUST_LOG=info
# The sandbox behind Boat: T3's server and the watchdog, answering only once resumed.
node "$here/fake-machine.mjs" 47900 >"$out/fake-machine.log" 2>&1 & machine=$!
trap 'kill $machine 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:47900/ && break; sleep 0.1; done
status=0
dbus-run-session -- xvfb-run -a -s "-screen 0 1280x800x24" bash -c '
  tauri-driver >"$0/tauri-driver.log" 2>&1 & d=$!
  for _ in $(seq 1 50); do curl -sf http://127.0.0.1:4444/status >/dev/null && break; sleep 0.2; done
  node "$1/app.e2e.mjs" "$2" "$0/screenshots"; s=$?
  kill $d 2>/dev/null || true; exit $s
' "$out" "$here" "$app" || status=$?
cp "$home/boat-calls.log" "$out/boat-calls.log" 2>/dev/null || true
cp "$home/t3-calls.log" "$out/t3-calls.log" 2>/dev/null || true
cp "$home/machine-requests.log" "$out/machine-requests.log" 2>/dev/null || true
echo "Requests that reached the (fake) machine:"; sed -E 's/^[^ ]+ //' "$out/machine-requests.log" 2>/dev/null | sort | uniq -c || echo "  (none)"
# Delivered once, for the intentional open: nothing else got through to the machine.
if [ "$(grep -c '^.* DELIVERED ' "$out/machine-requests.log" 2>/dev/null)" != 1 ] || ! grep -q 'DELIVERED /ws/voice' "$out/machine-requests.log"; then
  echo "want exactly one socket delivered to the machine, the dictation one"; status=1
fi
# The app's own log (OSS-63): every wake names its cause.
cp "$home/.local/share/dev.t3boat.app/logs/t3boat.log" "$out/t3boat.log" 2>/dev/null || true
echo "Wake causes the app logged:"; grep -E 'waking ' "$out/t3boat.log" || echo "  (none)"
if [ "$(grep -cE 'waking bx_e2e00001 for ' "$out/t3boat.log" 2>/dev/null)" != 1 ] || ! grep -q 'waking bx_e2e00001 for a request to /ws/voice' "$out/t3boat.log"; then
  echo "want exactly one logged wake, for the dictation socket"; status=1
fi
echo "Boat CLI calls made by the app:"; sort "$out/boat-calls.log" | uniq -c || true
# The app must not have tried to change the (fake) sandbox while only being looked at and
# probed; after the intentional open (marked `## intentional`), exactly one resume and nothing else.
calls() { sed -E 's/^(--[a-z-]+ )*//' "$out/boat-calls.log" 2>/dev/null; }
mutating='^(resume|stop|delete|new|exec|scp|host|snapshot [^s]|snapshot rm) '
if calls | sed '/^## intentional/,$d' | grep -qE "$mutating"; then
  echo "the app tried to change a sandbox before any intentional action"; status=1
fi
after="$(calls | sed -n '/^## intentional/,$p' | grep -E "$mutating" || true)"
if ! grep -q '^## intentional' "$out/boat-calls.log" 2>/dev/null || [ "$(printf '%s\n' "$after" | grep -c '^resume ')" != 1 ] || printf '%s\n' "$after" | grep -vqE '^(resume |$)'; then
  echo "want exactly one resume after the intentional action, got:"; printf '%s\n' "$after"; status=1
fi
exit $status
