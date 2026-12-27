#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-upload-mapping.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf -- "$TEMP_DIR"' EXIT

mkdir -p "$TEMP_DIR/bin"
cat > "$TEMP_DIR/bin/findmnt" <<'FAKE_FINDMNT'
#!/usr/bin/env bash
set -Eeuo pipefail
[[ "${1:-}" == "-n" && "${2:-}" == "-o" && "${3:-}" == "OPTIONS" && "${4:-}" == "--target" ]] || exit 2
printf '%s\\n' "${FAKE_FINDMNT_OPTIONS:-rw,relatime}"
FAKE_FINDMNT
chmod +x "$TEMP_DIR/bin/findmnt"
TEST_PATH="$TEMP_DIR/bin:$PATH"

LIVE="$TEMP_DIR/live/back-end/public/uploads"
CANDIDATE="$TEMP_DIR/candidate/back-end/public/uploads"
mkdir -p "$LIVE/products" "$LIVE/banners" "$CANDIDATE/products" "$CANDIDATE/banners"
printf 'live persistent asset\n' > "$LIVE/products/shared.webp"
printf 'candidate copy\n' > "$CANDIDATE/products/shared.webp"

# A populated Candidate directory with a distinct inode must be reported as
# separate; the helper must not replace it or modify either tree.
before_live="$(find "$LIVE" -type f -printf '.' | wc -c | tr -d '[:space:]')"
before_candidate="$(find "$CANDIDATE" -type f -printf '.' | wc -c | tr -d '[:space:]')"
separate_output="$(
  STAGING_LIVE_UPLOAD_ROOT="$LIVE" \
  STAGING_CANDIDATE_UPLOAD_ROOT="$CANDIDATE" \
  STAGING_SERVICE_USER="$(id -un)" \
  PATH="$TEST_PATH" bash "$INSPECTOR"
)"
grep -Fq 'Mapping status: SEPARATE DIRECTORIES' <<<"$separate_output"
grep -Fq 'CUTOVER BLOCKER: Candidate uploads are not yet mapped' <<<"$separate_output"
grep -Fq 'Permission result: PASS (rwx access and read-write mounts for the configured service account).' <<<"$separate_output"
[[ "$(find "$LIVE" -type f -printf '.' | wc -c | tr -d '[:space:]')" == "$before_live" ]]
[[ "$(find "$CANDIDATE" -type f -printf '.' | wc -c | tr -d '[:space:]')" == "$before_candidate" ]]

# A Candidate root symlink to the Live root must resolve to the same device/inode.
CANDIDATE_LINK="$TEMP_DIR/candidate-mapped"
ln -s "$LIVE" "$CANDIDATE_LINK"
mapped_output="$(
  STAGING_LIVE_UPLOAD_ROOT="$LIVE" \
  STAGING_CANDIDATE_UPLOAD_ROOT="$CANDIDATE_LINK" \
  STAGING_SERVICE_USER="$(id -un)" \
  PATH="$TEST_PATH" bash "$INSPECTOR"
)"
grep -Fq 'Candidate root symlink:   yes' <<<"$mapped_output"
grep -Fq 'Mapping status: SAME UNDERLYING DIRECTORY (device/inode match).' <<<"$mapped_output"
grep -Fq 'Permission result: PASS (rwx access and read-write mounts for the configured service account).' <<<"$mapped_output"

# A read-only filesystem is a hard blocker even when Unix mode bits are rwx.
if FAKE_FINDMNT_OPTIONS="ro,relatime" PATH="$TEST_PATH" \
   STAGING_LIVE_UPLOAD_ROOT="$LIVE" \
   STAGING_CANDIDATE_UPLOAD_ROOT="$CANDIDATE_LINK" \
   STAGING_SERVICE_USER="$(id -un)" \
   bash "$INSPECTOR" > "$TEMP_DIR/read-only.out" 2>&1; then
  echo "FAIL: inspector accepted a read-only upload mount."
  exit 1
fi
grep -Fq 'Live upload root mount mode: READ-ONLY.' "$TEMP_DIR/read-only.out"
grep -Fq 'Permission result: BLOCKED' "$TEMP_DIR/read-only.out"

# When run as a different account context, do not claim service-user access.
unverified_output="$(
  STAGING_LIVE_UPLOAD_ROOT="$LIVE" \
  STAGING_CANDIDATE_UPLOAD_ROOT="$CANDIDATE_LINK" \
  STAGING_SERVICE_USER="nonexistent-service-account" \
  PATH="$TEST_PATH" bash "$INSPECTOR"
)"
grep -Fq 'Permission result: NOT VERIFIED' <<<"$unverified_output"

# Missing roots must fail closed without creating them.
if STAGING_LIVE_UPLOAD_ROOT="$LIVE" \
   STAGING_CANDIDATE_UPLOAD_ROOT="$TEMP_DIR/missing" \
   STAGING_SERVICE_USER="$(id -un)" \
   PATH="$TEST_PATH" bash "$INSPECTOR" >"$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: mapping inspector accepted a missing Candidate directory."
  exit 1
fi
grep -Fq 'ERROR: Candidate upload directory is missing' "$TEMP_DIR/missing.out"
[[ ! -e "$TEMP_DIR/missing" ]]

echo "PASS: upload mapping inspector distinguishes separate roots from shared storage, checks service-account access, and makes no filesystem changes."
