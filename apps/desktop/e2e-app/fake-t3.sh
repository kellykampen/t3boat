#!/usr/bin/env bash
# A stand-in for T3 Code's launcher (~/.t3/bin/t3): only its version.
echo "$*" >> "$HOME/t3-calls.log"
[ "${1:-}" = --version ] && { echo "t3 v0.0.21"; exit 0; }
echo "fake t3: $* is not part of this test" >&2
exit 1
