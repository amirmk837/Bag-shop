#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-data.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

LIVE="$TEMP_DIR/live"
CANDIDATE="$TEMP_DIR/candidate"
for area in products banners; do
  mkdir -p "$LIVE/back-end/public/uploads/$area" \
    "$CANDIDATE/back-end/public/uploads/$area"
  printf '%s fixture\n' "$area" > "$LIVE/back-end/public/uploads/$area/shared.webp"
  cp "$LIVE/back-end/public/uploads/$area/shared.webp" \
    "$CANDIDATE/back-end/public/uploads/$area/shared.webp"
done
mkdir -p "$LIVE/front-end/dist" "$CANDIDATE/front-end/dist"
printf '<html>live</html>\n' > "$LIVE/front-end/dist/index.html"
printf '<html>candidate</html>\n' > "$CANDIDATE/front-end/dist/index.html"

output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Live persistent uploads' <<<"$output"
grep -Fq 'Candidate persistent uploads' <<<"$output"
grep -Fq 'Live frontend dist' <<<"$output"
grep -Fq 'Candidate frontend dist' <<<"$output"
grep -Fq 'Regular files: 2' <<<"$output"
grep -Fq 'index.html: present' <<<"$output"
grep -Fq 'Status: IDENTICAL (relative paths and SHA-256 contents match)' <<<"$output"
for area in products banners; do
  grep -Fq "Integrity comparison: $area" <<<"$output"
done

# An optional upload subdirectory missing on both sides is an empty tree,
# not a missing asset root. A file on only one side must still be detected.
grep -Fq 'Directory roots: Live missing (treated as empty); Candidate missing (treated as empty)' <<<"$output"
mkdir -p "$LIVE/back-end/public/uploads/site"
printf 'live site asset\n' > "$LIVE/back-end/public/uploads/site/site-logo.webp"
if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" \
   bash "$INSPECTOR" > "$TEMP_DIR/site-difference.out" 2>&1; then
  echo "FAIL: inspector accepted a Live-only optional site asset."
  exit 1
fi
grep -Fq 'Directory roots: Live present; Candidate missing (treated as empty)' "$TEMP_DIR/site-difference.out"
grep -Fq 'Live-only paths: 1; Candidate-only paths: 0; content mismatches: 0' "$TEMP_DIR/site-difference.out"
if grep -Fq 'site-logo.webp' "$TEMP_DIR/site-difference.out"; then
  echo "FAIL: optional asset filename was exposed."
  exit 1
fi
rm -rf "$LIVE/back-end/public/uploads/site"

# Deliberately introduce both a missing/extra relative path and a content
# mismatch. The report must quantify these differences without naming files.
printf 'changed candidate bytes\n' > "$CANDIDATE/back-end/public/uploads/products/shared.webp"
printf 'candidate-only fixture\n' > "$CANDIDATE/back-end/public/uploads/products/candidate-only.webp"
if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" \
   bash "$INSPECTOR" > "$TEMP_DIR/different.out" 2>&1; then
  echo "FAIL: inspector accepted non-identical upload trees."
  exit 1
fi
grep -Fq 'Status: DIFFERENT (preserve both trees; manual merge/reconciliation is required)' "$TEMP_DIR/different.out"
grep -Fq 'Live-only paths: 1; Candidate-only paths: 1; content mismatches: 1' "$TEMP_DIR/different.out"

if grep -Fq 'shared.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'live-only.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'changed candidate bytes' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only fixture' "$TEMP_DIR/different.out" ||
   grep -Fq 'live-only fixture' "$TEMP_DIR/different.out"; then
  echo "FAIL: an asset filename or file content was exposed."
  exit 1
fi

if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$TEMP_DIR/missing" \
   bash "$INSPECTOR" > "$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted missing Candidate asset roots."
  exit 1
fi
grep -Fq 'Status: MISSING' "$TEMP_DIR/missing.out"
echo "PASS: asset inventory and SHA-256 comparison expose counts only and fail closed on differences or missing roots."
