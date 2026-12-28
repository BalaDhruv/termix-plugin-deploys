#!/usr/bin/env bash
# Harmless stand-in for a deploy script. Contacts nothing.
set -euo pipefail
case "${1:-}" in
  ok) for i in $(seq 1 20); do echo "line $i"; sleep 0.1; done ;;
  fail) echo "about to fail" >&2; exit 3 ;;
  slow) echo "child starting"; sleep 300 & echo "child $!"; wait ;;
  secret) echo "the secret is ${TEST_SECRET:-unset}" ;;
  mixed) printf super; sleep 0.2; echo "other stream" >&2; sleep 0.2; echo secret1 ;;
  *) echo "unknown target" >&2; exit 2 ;;
esac
