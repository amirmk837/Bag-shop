#!/usr/bin/env bash
set -Eeuo pipefail

LIVE_ROOT="${STAGING_LIVE_ROOT:-/var/www/persoona-staging}"
CANDIDATE_ROOT="${STAGING_CANDIDATE_ROOT:-/var/www/persoona-staging-candidate}"
failures=0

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

echo "Read-only Staging asset inventory. No filenames or file contents are printed."
echo "Live root:      $LIVE_ROOT"
echo "Candidate root: $CANDIDATE_ROOT"

report_tree "Live persistent uploads" "$LIVE_ROOT/back-end/public/uploads" uploads
report_tree "Candidate persistent uploads" "$CANDIDATE_ROOT/back-end/public/uploads" uploads
report_tree "Live frontend dist" "$LIVE_ROOT/front-end/dist" frontend
report_tree "Candidate frontend dist" "$CANDIDATE_ROOT/front-end/dist" frontend

printf '\nResult: '
if (( failures == 0 )); then
  echo "PASS: all four asset roots exist and frontend builds contain a non-empty index.html."
  echo "NOTE: matching counts do not prove file-by-file equality or backup recoverability."
  exit 0
fi

printf 'BLOCKED: %s asset check(s) require review. No files or directories were changed.\n' "$failures"
exit 1
