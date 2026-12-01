#!/bin/sh
# Strix output contract check. Run inside the worker image from /app:
#   docker run --rm --entrypoint apps/worker/contract/run.sh <worker image>
# Has the installed Strix write a run with its own writer classes, then checks the worker parses it.
set -eu
if [ -z "${STRIX_PYTHON:-}" ]; then
  echo "contract check failed: STRIX_PYTHON is not set (run this inside the worker image)" >&2
  exit 1
fi
strix --version
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
"$STRIX_PYTHON" apps/worker/contract/generate_run.py "$dir"
bun apps/worker/contract/check-run.ts "$dir"
