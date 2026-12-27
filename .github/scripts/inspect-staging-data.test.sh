#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-data.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

LIVE="$TEMP_DIR/live"
CANDIDATE="$TEMP_DIR/candidate"
mkdir -p "$LIVE/back-end/public/uploads/products" \
  "$CANDIDATE/back-end/public/uploads/products" \
  "$LIVE/front-end/dist" "$CANDIDATE/front-end/dist"

printf 'live upload fixture\n' > "$LIVE/back-end/public/uploads/products/live.webp"
printf 'candidate upload fixture\n' > "$CANDIDATE/back-end/public/uploads/products/candidate.webp"
printf '<html>live</html>\n' > "$LIVE/front-end/dist/index.html"
printf '<html>candidate</html>\n' > "$CANDIDATE/front-end/dist/index.html"

output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Live persistent uploads' <<<"$output"
grep -Fq 'Candidate persistent uploads' <<<"$output"
grep -Fq 'Live frontend dist' <<<"$output"
grep -Fq 'Candidate frontend dist' <<<"$output"
grep -Fq 'Regular files: 1' <<<"$output"
grep -Fq 'index.html: present' <<<"$output"

if grep -Fq 'live.webp' <<<"$output" ||
   grep -Fq 'candidate.webp' <<<"$output" ||
   grep -Fq 'live upload fixture' <<<"$output" ||
   grep -Fq 'candidate upload fixture' <<<"$output"; then
  echo "FAIL: an asset filename or file content was exposed."
  exit 1
fi

if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$TEMP_DIR/missing"   bash "$INSPECTOR" >"$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted missing Candidate asset roots."
  exit 1
fi

grep -Fq 'Status: MISSING' "$TEMP_DIR/missing.out"
echo "PASS: asset inventory reports metadata only and fails closed on missing roots."
