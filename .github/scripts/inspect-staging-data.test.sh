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
grep -Fq 'Directories: Live missing; Candidate missing' <<<"$output"

# A Live-only asset does not prevent Candidate from safely using the Live store:
# every Candidate path/content is already present in Live.
printf 'live-only fixture\n' > "$LIVE/back-end/public/uploads/products/live-only.webp"
subset_output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Live-only paths: 1; Candidate-only paths: 0; content mismatches: 0' <<<"$subset_output"
grep -Fq 'Status: CANDIDATE SUBSET OF LIVE (all Candidate files exist unchanged in Live)' <<<"$subset_output"

# A missing optional Candidate subdirectory is safe only when Live is the
# intended persistent source; no data is lost by reusing the Live store.
mkdir -p "$LIVE/back-end/public/uploads/site"
printf 'live site asset\n' > "$LIVE/back-end/public/uploads/site/site-logo.webp"
site_output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Directories: Live present; Candidate missing' <<<"$site_output"
grep -Fq 'Integrity comparison: site' <<<"$site_output"
grep -Fq 'Status: CANDIDATE SUBSET OF LIVE (all Candidate files exist unchanged in Live)' <<<"$site_output"

# After an approved mapping, the Candidate uploads root becomes a symlink.
# Inventory must follow that root to compare the same storage tree, while still
# detecting symlinks located inside the resolved tree.
CANDIDATE_UPLOAD="$CANDIDATE/back-end/public/uploads"
mv "$CANDIDATE_UPLOAD" "$CANDIDATE/back-end/public/uploads-preserved"
ln -s "$LIVE/back-end/public/uploads" "$CANDIDATE_UPLOAD"
mapped_output="$(STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" bash "$INSPECTOR")"
grep -Fq 'Candidate persistent uploads' <<<"$mapped_output"
grep -Fq 'Status: symlink' <<<"$mapped_output"
grep -Fq 'Status: IDENTICAL (relative paths and SHA-256 contents match)' <<<"$mapped_output"
grep -Fq 'Live files: 4; Candidate files: 4; shared paths: 4' <<<"$mapped_output"
unlink "$CANDIDATE_UPLOAD"
mv "$CANDIDATE/back-end/public/uploads-preserved" "$CANDIDATE_UPLOAD"

# Candidate-only files or content mismatches must remain blocked.
printf 'changed candidate bytes\n' > "$CANDIDATE/back-end/public/uploads/products/shared.webp"
printf 'candidate-only fixture\n' > "$CANDIDATE/back-end/public/uploads/products/candidate-only.webp"
if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$CANDIDATE" \
   bash "$INSPECTOR" > "$TEMP_DIR/different.out" 2>&1; then
  echo "FAIL: inspector accepted Candidate-only or changed asset content."
  exit 1
fi
grep -Fq 'Status: DIFFERENT (Candidate has unique or changed content; preserve both trees)' "$TEMP_DIR/different.out"
grep -Fq 'Live-only paths: 2; Candidate-only paths: 1; content mismatches: 1' "$TEMP_DIR/different.out"

if grep -Fq 'shared.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'live-only.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'site-logo.webp' "$TEMP_DIR/different.out" ||
   grep -Fq 'changed candidate bytes' "$TEMP_DIR/different.out" ||
   grep -Fq 'candidate-only fixture' "$TEMP_DIR/different.out" ||
   grep -Fq 'live-only fixture' "$TEMP_DIR/different.out" ||
   grep -Fq 'live site asset' "$TEMP_DIR/different.out"; then
  echo "FAIL: an asset filename or file content was exposed."
  exit 1
fi

if STAGING_LIVE_ROOT="$LIVE" STAGING_CANDIDATE_ROOT="$TEMP_DIR/missing" \
   bash "$INSPECTOR" > "$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted missing Candidate asset roots."
  exit 1
fi
grep -Fq 'Status: MISSING' "$TEMP_DIR/missing.out"
echo "PASS: asset inventory and SHA-256 comparison accept a safe Live superset and block Candidate-only or changed content without exposing filenames."
