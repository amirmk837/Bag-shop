#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-data.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

LIVE="$TEMP_DIR/live"
CANDIDATE="$TEMP_DIR/candidate"
for area in products banners site footer-trust; do
  mkdir -p "$LIVE/back-end/public/uploads/$area" \
    "$CANDIDATE/back-end/public/uploads/$area"
  printf '%s fixture\\n' "$area" > "$LIVE/back-end/public/uploads/$area/shared.webp"
  cp "$LIVE/back-end/public/uploads/$area/shared.webp" \
    "$CANDIDATE/back-end/public/uploads/$area/shared.webp"
done
mkdir -p "$LIVE/front-end/dist" "$CANDIDATE/front-end/dist"
printf '<html>live</html>\\n' > "$LIVE/front-end/dist/index.html"
printf '<html>candidate</html>\\n' > "$CANDIDATE/front-end/dist/index.html"

output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Live persistent uploads' <<<"$output"
grep -Fq 'Candidate persistent uploads' <<<"$output"
grep -Fq 'Live frontend dist' <<<"$output"
grep -Fq 'Candidate frontend dist' <<<"$output"
grep -Fq 'Regular files: 4' <<<"$output"
grep -Fq 'index.html: present' <<<"$output"
grep -Fq 'Status: IDENTICAL (relative paths and SHA-256 contents match)' <<<"$output"
for area in products banners site footer-trust; do
  grep -Fq "Integrity comparison: $area" <<<"$output"
done

# Deliberately introduce both a missing/extra relative path and a content
# mismatch. The report must quantify these differences without naming files.
printf 'changed candidate bytes\\n' > "$CANDIDATE/back-end/public/uploads/products/shared.webp"
printf 'candidate-only fixture\\n' > "$CANDIDATE/back-end/public/uploads/products/candidate-only.webp"
if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" \
   bash "$INSPECTOR" > "$TEMP_DIR/different.out" 2>&1; then
  echo "FAIL: inspector accepted non-identical upload trees."
  exit 1
fi
grep -Fq 'Status: DIFFERENT (preserve both trees; manual merge/reconciliation is required)' "$TEMP_DIR/different.out"
grep -Fq 'Live-only paths: 0; Candidate-only paths: 1; content mismatches: 1' "$TEMP_DIR/different.out"

if grep -Fq 'shared.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'changed candidate bytes' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only fixture' "$TEMP_DIR/different.out"; then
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
