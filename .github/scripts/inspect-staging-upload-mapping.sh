#!/usr/bin/env bash
set -Eeuo pipefail

LIVE_UPLOAD_ROOT="${STAGING_LIVE_UPLOAD_ROOT:-/var/www/persoona-staging/back-end/public/uploads}"
CANDIDATE_UPLOAD_ROOT="${STAGING_CANDIDATE_UPLOAD_ROOT:-/var/www/persoona-staging-candidate/back-end/public/uploads}"
SERVICE_USER="${STAGING_SERVICE_USER:-deploy}"
CURRENT_USER="$(id -un 2>/dev/null || true)"

echo "Read-only persistent upload mapping inspection."
echo "This helper does not create, move, rename, copy, link, or delete any path."

if [[ ! -d "$LIVE_UPLOAD_ROOT" ]]; then
  echo "ERROR: Live persistent upload directory is missing or unreadable."
  exit 1
fi
if [[ ! -d "$CANDIDATE_UPLOAD_ROOT" ]]; then
  echo "ERROR: Candidate upload directory is missing or unreadable."
  exit 1
fi

LIVE_REAL="$(readlink -f -- "$LIVE_UPLOAD_ROOT" 2>/dev/null || true)"
CANDIDATE_REAL="$(readlink -f -- "$CANDIDATE_UPLOAD_ROOT" 2>/dev/null || true)"
if [[ -z "$LIVE_REAL" || -z "$CANDIDATE_REAL" ||
      ! -d "$LIVE_REAL" || ! -d "$CANDIDATE_REAL" ]]; then
  echo "ERROR: One or both upload roots could not be resolved."
  exit 1
fi

if ! LIVE_IDENTITY="$(stat -Lc '%d:%i' -- "$LIVE_UPLOAD_ROOT" 2>/dev/null)" ||
   ! CANDIDATE_IDENTITY="$(stat -Lc '%d:%i' -- "$CANDIDATE_UPLOAD_ROOT" 2>/dev/null)"; then
  echo "ERROR: Upload directory device/inode identity could not be inspected."
  exit 1
fi

if [[ -L "$CANDIDATE_UPLOAD_ROOT" ]]; then
  CANDIDATE_LINK="yes"
else
  CANDIDATE_LINK="no"
fi

printf 'Service account expected: %s\n' "$SERVICE_USER"
printf 'Diagnostic account:       %s\n' "${CURRENT_USER:-<unavailable>}"
printf 'Live resolved root:       %s\n' "$LIVE_REAL"
printf 'Candidate resolved root:  %s\n' "$CANDIDATE_REAL"
printf 'Candidate root symlink:   %s\n' "$CANDIDATE_LINK"

if [[ "$LIVE_IDENTITY" == "$CANDIDATE_IDENTITY" ]]; then
  echo "Mapping status: SAME UNDERLYING DIRECTORY (device/inode match)."
else
  echo "Mapping status: SEPARATE DIRECTORIES (device/inode differ)."
  echo "CUTOVER BLOCKER: Candidate uploads are not yet mapped to persistent Live storage."
fi

check_directory_access() {
  local label="$1"
  local directory="$2"
  local access=""
  local mount_options=""

  [[ -r "$directory" ]] && access+="r" || access+="-"
  [[ -w "$directory" ]] && access+="w" || access+="-"
  [[ -x "$directory" ]] && access+="x" || access+="-"
  printf '%s access for current diagnostic account: %s\n' "$label" "$access"

  if [[ "$access" != "rwx" ]]; then
    echo "WARNING: current diagnostic account lacks full read/write/search access."
    return 1
  fi

  if ! command -v findmnt >/dev/null 2>&1 ||
     ! mount_options="$(findmnt -n -o OPTIONS --target "$directory" 2>/dev/null)" ||
     [[ -z "$mount_options" ]]; then
    echo "$label mount mode: NOT VERIFIED (findmnt did not return mount options)."
    return 1
  fi

  case ",$mount_options," in
    *,ro,*)
      echo "$label mount mode: READ-ONLY."
      return 1
      ;;
    *,rw,*)
      echo "$label mount mode: READ-WRITE."
      ;;
    *)
      echo "$label mount mode: NOT VERIFIED (no rw/ro flag was returned)."
      return 1
      ;;
  esac
  return 0
}

if [[ "$CURRENT_USER" == "$SERVICE_USER" ]]; then
  permission_failures=0
  if ! check_directory_access "Live upload root" "$LIVE_UPLOAD_ROOT"; then
    permission_failures=$((permission_failures + 1))
  fi
  if ! check_directory_access "Candidate upload root" "$CANDIDATE_UPLOAD_ROOT"; then
    permission_failures=$((permission_failures + 1))
  fi

  for area in products banners site footer-trust; do
    for side in live candidate; do
      if [[ "$side" == "live" ]]; then
        area_path="$LIVE_UPLOAD_ROOT/$area"
      else
        area_path="$CANDIDATE_UPLOAD_ROOT/$area"
      fi
      if [[ -d "$area_path" ]]; then
        if ! check_directory_access "$side/$area" "$area_path"; then
          permission_failures=$((permission_failures + 1))
        fi
      else
        printf '%s/%s: absent (application may create it at startup; parent access is checked)\n' "$side" "$area"
      fi
    done
  done

  if (( permission_failures > 0 )); then
    printf 'Permission result: BLOCKED (%s directory access check(s) failed).\n' "$permission_failures"
    exit 1
  fi
  echo "Permission result: PASS (rwx access and read-write mounts for the configured service account)."
else
  echo "Permission result: NOT VERIFIED (run this read-only helper as the configured service account to assess its access)."
fi

echo "NOTE: a matching directory identity proves path mapping, not backup recoverability."
echo "NOTE: exit status 0 means the inspection completed; SEPARATE DIRECTORIES still blocks cutover."
