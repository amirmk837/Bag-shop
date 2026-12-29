#!/usr/bin/env bash
set -Eeuo pipefail

LIVE_ROOT="${STAGING_LIVE_ROOT:-/var/www/persoona-staging}"
CANDIDATE_ROOT="${STAGING_CANDIDATE_ROOT:-/var/www/persoona-staging-candidate}"
failures=0

compare_tree_contents() {
  local label="$1"
  local live_dir="$2"
  local candidate_dir="$3"
  local live_list="$COMPARE_TEMP/live.names"
  local candidate_list="$COMPARE_TEMP/candidate.names"
  local live_only="$COMPARE_TEMP/live-only.names"
  local candidate_only="$COMPARE_TEMP/candidate-only.names"
  local common="$COMPARE_TEMP/common.names"
  local rel live_hash candidate_hash live_scan_dir candidate_scan_dir
  local live_files candidate_files common_files live_only_count candidate_only_count
  local changed=0 live_links candidate_links
  local live_status candidate_status

  printf '\n--- Integrity comparison: %s ---\n' "$label"
  live_status="missing"
  candidate_status="missing"
  [[ -d "$live_dir" ]] && live_status="present"
  [[ -d "$candidate_dir" ]] && candidate_status="present"
  printf 'Directories: Live %s; Candidate %s\n' "$live_status" "$candidate_status"

  if [[ "$live_status" == "present" ]]; then
    live_scan_dir="$(readlink -f -- "$live_dir" 2>/dev/null || true)"
    if [[ -z "$live_scan_dir" || ! -d "$live_scan_dir" ]] ||
       ! find "$live_scan_dir" -type f -printf '%P\0' 2>/dev/null | LC_ALL=C sort -z > "$live_list"; then
      echo "Status: BLOCKED (Live file-path inventory or root resolution failed)"
      failures=$((failures + 1))
      return
    fi
  else
    live_scan_dir=""
    : > "$live_list"
  fi

  if [[ "$candidate_status" == "present" ]]; then
    candidate_scan_dir="$(readlink -f -- "$candidate_dir" 2>/dev/null || true)"
    if [[ -z "$candidate_scan_dir" || ! -d "$candidate_scan_dir" ]] ||
       ! find "$candidate_scan_dir" -type f -printf '%P\0' 2>/dev/null | LC_ALL=C sort -z > "$candidate_list"; then
      echo "Status: BLOCKED (Candidate file-path inventory or root resolution failed)"
      failures=$((failures + 1))
      return
    fi
  else
    candidate_scan_dir=""
    : > "$candidate_list"
  fi

  if ! LC_ALL=C comm -z -23 "$live_list" "$candidate_list" > "$live_only" ||
     ! LC_ALL=C comm -z -13 "$live_list" "$candidate_list" > "$candidate_only" ||
     ! LC_ALL=C comm -z -12 "$live_list" "$candidate_list" > "$common"; then
    echo "Status: BLOCKED (relative-path comparison failed)"
    failures=$((failures + 1))
    return
  fi

  live_files="$(tr -cd '\000' < "$live_list" | wc -c | tr -d '[:space:]')"
  candidate_files="$(tr -cd '\000' < "$candidate_list" | wc -c | tr -d '[:space:]')"
  common_files="$(tr -cd '\000' < "$common" | wc -c | tr -d '[:space:]')"
  live_only_count="$(tr -cd '\000' < "$live_only" | wc -c | tr -d '[:space:]')"
  candidate_only_count="$(tr -cd '\000' < "$candidate_only" | wc -c | tr -d '[:space:]')"

  while IFS= read -r -d '' rel; do
    if ! live_hash="$(sha256sum < "$live_scan_dir/$rel" | awk '{print $1}')" ||
       ! candidate_hash="$(sha256sum < "$candidate_scan_dir/$rel" | awk '{print $1}')"; then
      echo "Status: BLOCKED (one or more file checksums could not be calculated)"
      failures=$((failures + 1))
      return
    fi
    if [[ "$live_hash" != "$candidate_hash" ]]; then
      changed=$((changed + 1))
    fi
  done < "$common"

  live_links=0
  candidate_links=0
  if [[ "$live_status" == "present" ]]; then
    live_links="$(find "$live_scan_dir" -type l -printf '.' 2>/dev/null | wc -c | tr -d '[:space:]')"
  fi
  if [[ "$candidate_status" == "present" ]]; then
    candidate_links="$(find "$candidate_scan_dir" -type l -printf '.' 2>/dev/null | wc -c | tr -d '[:space:]')"
  fi

  printf 'Live files: %s; Candidate files: %s; shared paths: %s\n' "$live_files" "$candidate_files" "$common_files"
  printf 'Live-only paths: %s; Candidate-only paths: %s; content mismatches: %s\n' "$live_only_count" "$candidate_only_count" "$changed"
  printf 'Symlinks: Live %s; Candidate %s\n' "$live_links" "$candidate_links"
  echo "No filenames, file hashes, or file contents are printed."

  if (( candidate_only_count > 0 || changed > 0 || live_links > 0 || candidate_links > 0 )); then
    echo "Status: DIFFERENT (Candidate has unique or changed content; preserve both trees)"
    failures=$((failures + 1))
  elif (( live_only_count > 0 )); then
    echo "Status: CANDIDATE SUBSET OF LIVE (all Candidate files exist unchanged in Live)"
  else
    echo "Status: IDENTICAL (relative paths and SHA-256 contents match)"
  fi
}

report_tree() {
  local label="$1"
  local path="$2"
  local kind="$3"
  local resolved bytes files link_status

  printf '\n--- %s ---\n' "$label"
  printf 'Path: %s\n' "$path"

  if [[ ! -d "$path" ]]; then
    echo "Status: MISSING (no directory was created)"
    failures=$((failures + 1))
    return
  fi

  link_status="directory"
  if [[ -L "$path" ]]; then
    link_status="symlink"
  fi

  resolved="$(readlink -f -- "$path" 2>/dev/null || true)"
  if [[ -z "$resolved" || ! -d "$resolved" ]]; then
    echo "Status: ERROR (could not resolve a readable directory)"
    failures=$((failures + 1))
    return
  fi

  if ! bytes="$(du -sb -- "$resolved" 2>/dev/null | awk 'NR == 1 {print $1}')"; then
    echo "Status: ERROR (directory size could not be collected)"
    failures=$((failures + 1))
    return
  fi
  if ! files="$(find "$resolved" -type f -printf '.' 2>/dev/null | wc -c | tr -d '[:space:]')"; then
    echo "Status: ERROR (file count could not be collected)"
    failures=$((failures + 1))
    return
  fi
  if [[ ! "$bytes" =~ ^[0-9]+$ || ! "$files" =~ ^[0-9]+$ ]]; then
    echo "Status: ERROR (metadata could not be collected)"
    failures=$((failures + 1))
    return
  fi

  printf 'Status: %s\n' "$link_status"
  printf 'Resolved path: %s\n' "$resolved"
  printf 'Apparent bytes: %s\n' "$bytes"
  printf 'Regular files: %s\n' "$files"

  if [[ "$kind" == "frontend" ]]; then
    if [[ -s "$resolved/index.html" ]]; then
      echo "index.html: present"
    else
      echo "index.html: MISSING or empty"
      failures=$((failures + 1))
    fi
  fi
}

echo "Read-only Staging asset inventory and SHA-256 comparison. No filenames, file hashes, or file contents are printed."
echo "Live root:      $LIVE_ROOT"
echo "Candidate root: $CANDIDATE_ROOT"

report_tree "Live persistent uploads" "$LIVE_ROOT/back-end/public/uploads" uploads
report_tree "Candidate persistent uploads" "$CANDIDATE_ROOT/back-end/public/uploads" uploads
report_tree "Live frontend dist" "$LIVE_ROOT/front-end/dist" frontend
report_tree "Candidate frontend dist" "$CANDIDATE_ROOT/front-end/dist" frontend

COMPARE_TEMP="$(mktemp -d "${TMPDIR:-/tmp}/persoona-upload-compare.XXXXXX")"
trap 'rm -rf -- "$COMPARE_TEMP"' EXIT
compare_tree_contents "Complete upload trees" \
  "$LIVE_ROOT/back-end/public/uploads" "$CANDIDATE_ROOT/back-end/public/uploads"
for upload_area in products banners site footer-trust; do
  compare_tree_contents "$upload_area" \
    "$LIVE_ROOT/back-end/public/uploads/$upload_area" \
    "$CANDIDATE_ROOT/back-end/public/uploads/$upload_area"
done

printf '\nResult: '
if (( failures == 0 )); then
  echo "PASS: all four asset roots exist and frontend builds contain a non-empty index.html."
  echo "NOTE: matching asset trees do not prove backup recoverability."
  exit 0
fi

printf 'BLOCKED: %s asset check(s) require review. No files or directories were changed.\n' "$failures"
exit 1
