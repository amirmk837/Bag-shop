#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${STAGING_APP_DIR:-/var/www/persoona-staging}"
LIVE_ROOT="${STAGING_LIVE_ROOT:-/var/www/persoona-staging}"
SERVICE="${STAGING_API_SERVICE:-persoona-staging-api}"
EXPECT_PROCESS_CWD_INSIDE="${STAGING_EXPECT_PROCESS_CWD_INSIDE:-true}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

if [[ "$EXPECT_PROCESS_CWD_INSIDE" != "true" && "$EXPECT_PROCESS_CWD_INSIDE" != "false" ]]; then
  echo "ERROR: STAGING_EXPECT_PROCESS_CWD_INSIDE must be true or false."
  exit 2
fi

section() {
  printf '\n=== %s ===\n' "$1"
}

failures=0

if ! command -v git >/dev/null 2>&1 || ! command -v systemctl >/dev/null 2>&1; then
  echo "ERROR: git and systemctl are required."
  exit 2
fi

# Resolve the source tree from the process actually serving the API. The
# workflow's historical Candidate path is only a fallback, never the database
# or source-of-truth when the service is running from an immutable release.
EARLY_ACTIVE_STATE="$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
EARLY_MAIN_PID="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
EARLY_PROCESS_CWD=""
ACTIVE_SOURCE_KIND="UNMAPPED"
ACTIVE_RELEASE_SHA=""
if [[ "$EARLY_ACTIVE_STATE" == "active" && "$EARLY_MAIN_PID" =~ ^[1-9][0-9]*$ && -d "/proc/$EARLY_MAIN_PID" ]]; then
  EARLY_PROCESS_CWD="$(readlink -f "/proc/$EARLY_MAIN_PID/cwd" 2>/dev/null || true)"
  case "$EARLY_PROCESS_CWD" in
    /var/www/persoona-staging/back-end)
      APP_DIR="/var/www/persoona-staging"
      ACTIVE_SOURCE_KIND="LIVE"
      ;;
    /var/www/persoona-staging-candidate/back-end)
      APP_DIR="/var/www/persoona-staging-candidate"
      ACTIVE_SOURCE_KIND="CANDIDATE"
      ;;
    /var/www/persoona-staging-releases/*/back-end)
      active_release_sha="${EARLY_PROCESS_CWD#/var/www/persoona-staging-releases/}"
      active_release_sha="${active_release_sha%/back-end}"
      if [[ "$active_release_sha" =~ ^[0-9a-f]{40}$ ]]; then
        ACTIVE_RELEASE_SHA="$active_release_sha"
        APP_DIR="/var/www/persoona-staging-releases/$ACTIVE_RELEASE_SHA"
        ACTIVE_SOURCE_KIND="IMMUTABLE_RELEASE"
      fi
      ;;
  esac
fi

if [[ "$ACTIVE_SOURCE_KIND" == "UNMAPPED" ]]; then
  echo "BLOCKED: active Staging API process source is not one of the approved Live, Candidate, or immutable Release roots."
  failures=$((failures + 1))
fi

if [[ ! -d "$APP_DIR" || -L "$APP_DIR" ]]; then
  echo "ERROR: active Staging application source directory is missing or symbolic: $APP_DIR"
  exit 2
fi

APP_DIR_REAL="$(readlink -f "$APP_DIR")"
if [[ "$APP_DIR_REAL" != "$APP_DIR" ]]; then
  echo "ERROR: active Staging application source path does not resolve to its approved canonical path."
  exit 2
fi
EXPECTED_SOURCE_TREE_VARS=(
  STAGING_EXPECT_BACKEND_SRC_TREE_SHA
  STAGING_EXPECT_BACKEND_PRISMA_TREE_SHA
  STAGING_EXPECT_BACKEND_PUBLIC_TREE_SHA
  STAGING_EXPECT_BACKEND_SERVER_BLOB_SHA
  STAGING_EXPECT_BACKEND_PACKAGE_BLOB_SHA
  STAGING_EXPECT_BACKEND_LOCK_BLOB_SHA
  STAGING_EXPECT_BACKEND_PRISMA_CONFIG_BLOB_SHA
  STAGING_EXPECT_FRONTEND_SRC_TREE_SHA
  STAGING_EXPECT_FRONTEND_PUBLIC_TREE_SHA
  STAGING_EXPECT_FRONTEND_INDEX_BLOB_SHA
  STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA
  STAGING_EXPECT_FRONTEND_PACKAGE_BLOB_SHA
  STAGING_EXPECT_FRONTEND_LOCK_BLOB_SHA
)

check_active_source_tree() {
  local rel_path="$1"
  local expected="$2"
  local label="$3"
  local actual

  if [[ ! "$expected" =~ ^[0-9a-f]{40}$ ]]; then
    printf 'FAIL: expected Git tree/blob identifier for %s is missing or invalid.\n' "$label"
    failures=$((failures + 1))
    return
  fi

  if [[ "$rel_path" == "front-end/vite.config.js" ]]; then
    if [[ ! -f "$APP_DIR_REAL/$rel_path" || -L "$APP_DIR_REAL/$rel_path" ]]; then
      printf 'FAIL: Active Staging Vite configuration is missing or symbolic: %s.\n' "$label"
      failures=$((failures + 1))
      return
    fi
    if ! actual="$(git -C "$APP_DIR_REAL" hash-object -- "$APP_DIR_REAL/$rel_path" 2>/dev/null)"; then
      printf 'FAIL: Active Staging Vite configuration could not be fingerprinted: %s.\n' "$label"
      failures=$((failures + 1))
      return
    fi
  elif ! actual="$(git -C "$APP_DIR_REAL" rev-parse "HEAD:$rel_path" 2>/dev/null)"; then
    printf 'FAIL: Active Staging source path is missing: %s.\n' "$label"
    failures=$((failures + 1))
    return
  fi

  if [[ "$actual" == "$expected" ]]; then
    printf 'PASS: Active Staging source matches exact GitHub %s.\n' "$label"
  else
    printf 'FAIL: Active Staging source differs from exact GitHub %s (actual %s; expected %s).\n' \
      "$label" "$actual" "$expected"
    failures=$((failures + 1))
  fi
}

section "Staging checkout (metadata only)"
if git -C "$APP_DIR_REAL" rev-parse --show-toplevel >/dev/null 2>&1; then
  actual_checkout_sha="$(git -C "$APP_DIR_REAL" rev-parse HEAD)"
  printf 'Checkout: %s\n' "$APP_DIR_REAL"
  printf 'Git SHA:  %s\n' "$actual_checkout_sha"
  if [[ "$ACTIVE_SOURCE_KIND" == "IMMUTABLE_RELEASE" ]]; then
    if [[ "$actual_checkout_sha" == "$ACTIVE_RELEASE_SHA" ]]; then
      echo "PASS: active API process CWD, immutable Release directory name, and Git HEAD SHA agree."
    else
      echo "FAIL: active API immutable Release directory SHA differs from its Git HEAD."
      failures=$((failures + 1))
    fi
  fi

  expected_source_tree_count=0
  for expected_var in "${EXPECTED_SOURCE_TREE_VARS[@]}"; do
    if [[ -n "${!expected_var:-}" ]]; then
      expected_source_tree_count=$((expected_source_tree_count + 1))
    fi
  done

  if (( expected_source_tree_count > 0 )); then
    if (( expected_source_tree_count != ${#EXPECTED_SOURCE_TREE_VARS[@]} )); then
      echo "ERROR: incomplete GitHub application source fingerprint set; refusing partial verification."
      failures=$((failures + 1))
    else
      check_active_source_tree "back-end/src" "$STAGING_EXPECT_BACKEND_SRC_TREE_SHA" "Backend application source"
      check_active_source_tree "back-end/prisma" "$STAGING_EXPECT_BACKEND_PRISMA_TREE_SHA" "Backend Prisma schema/migrations"
      check_active_source_tree "back-end/public" "$STAGING_EXPECT_BACKEND_PUBLIC_TREE_SHA" "Backend tracked public assets"
      check_active_source_tree "back-end/server.js" "$STAGING_EXPECT_BACKEND_SERVER_BLOB_SHA" "Backend server entrypoint"
      check_active_source_tree "back-end/package.json" "$STAGING_EXPECT_BACKEND_PACKAGE_BLOB_SHA" "Backend dependency manifest"
      check_active_source_tree "back-end/package-lock.json" "$STAGING_EXPECT_BACKEND_LOCK_BLOB_SHA" "Backend dependency lockfile"
      check_active_source_tree "back-end/prisma.config.ts" "$STAGING_EXPECT_BACKEND_PRISMA_CONFIG_BLOB_SHA" "Backend Prisma configuration"
      check_active_source_tree "front-end/src" "$STAGING_EXPECT_FRONTEND_SRC_TREE_SHA" "Frontend application source"
      check_active_source_tree "front-end/public" "$STAGING_EXPECT_FRONTEND_PUBLIC_TREE_SHA" "Frontend public assets"
      check_active_source_tree "front-end/index.html" "$STAGING_EXPECT_FRONTEND_INDEX_BLOB_SHA" "Frontend HTML entrypoint"
      check_active_source_tree "front-end/vite.config.js" "$STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA" "Frontend Vite configuration"
      check_active_source_tree "front-end/package.json" "$STAGING_EXPECT_FRONTEND_PACKAGE_BLOB_SHA" "Frontend dependency manifest"
      check_active_source_tree "front-end/package-lock.json" "$STAGING_EXPECT_FRONTEND_LOCK_BLOB_SHA" "Frontend dependency lockfile"
    fi
  fi
  if [[ "$ACTIVE_SOURCE_KIND" == "IMMUTABLE_RELEASE" ]]; then
    echo "Working tree: immutable Release source; tracked application fingerprints above are authoritative; generated build/manifest artifacts are not compared as source files."
  else
    printf 'Branch:   %s\n' "$(git -C "$APP_DIR_REAL" branch --show-current)"
    checkout_status="$(git -C "$APP_DIR_REAL" status --porcelain --untracked-files=all)"
    if [[ -z "$checkout_status" ]]; then
      echo "Working tree: clean"
    elif [[ "$checkout_status" == "?? front-end/.env.staging" &&
            -f "$APP_DIR_REAL/front-end/.env.staging" &&
            ! -L "$APP_DIR_REAL/front-end/.env.staging" ]]; then
      echo "Working tree: source files clean; only the expected generated public Staging frontend environment file is present."
      echo "The generated front-end/.env.staging file is not read, modified, or printed."
    elif bash "$SCRIPT_DIR/check-staging-candidate-mapped-worktree.sh" "$APP_DIR_REAL" "$LIVE_ROOT"; then
      echo "Working tree: mapped Staging checkout source files validated; persistent upload mapping preserved."
    else
      echo "Working tree: DIRTY (review the file names below; no file contents are printed)"
      printf '%s\n' "$checkout_status"
      failures=$((failures + 1))
    fi
  fi
else
  echo "ERROR: $APP_DIR_REAL is not a Git checkout."
  failures=$((failures + 1))
fi

section "Systemd service (no unit environment or secret values)"
ACTIVE_STATE="$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
MAIN_PID="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
FRAGMENT_PATH="$(systemctl show "$SERVICE" --property=FragmentPath --value 2>/dev/null || true)"
DROP_IN_PATHS="$(systemctl show "$SERVICE" --property=DropInPaths --value 2>/dev/null || true)"
SERVICE_WORKING_DIRECTORY="$(systemctl show "$SERVICE" --property=WorkingDirectory --value 2>/dev/null || true)"
SERVICE_USER="$(systemctl show "$SERVICE" --property=User --value 2>/dev/null || true)"
ACTIVE_SINCE="$(systemctl show "$SERVICE" --property=ActiveEnterTimestamp --value 2>/dev/null || true)"
printf 'Service:      %s\n' "$SERVICE"
printf 'ActiveState:  %s\n' "${ACTIVE_STATE:-<unavailable>}"
printf 'MainPID:      %s\n' "${MAIN_PID:-<unavailable>}"
printf 'Unit file:    %s\n' "${FRAGMENT_PATH:-<unavailable>}"
printf 'Working dir:  %s\n' "${SERVICE_WORKING_DIRECTORY:-<unavailable>}"
printf 'Service user: %s\n' "${SERVICE_USER:-<unavailable>}"
printf 'Active since: %s\n' "${ACTIVE_SINCE:-<unavailable>}"
if [[ -n "$DROP_IN_PATHS" ]]; then
  for drop_in in $DROP_IN_PATHS; do
    case "$drop_in" in
      "/etc/systemd/system/$SERVICE.d/"*.conf)
        printf 'Unit drop-in: %s\n' "${drop_in##*/}"
        ;;
      *)
        echo "Unit drop-in: <nonstandard path withheld>"
        ;;
    esac
  done
else
  echo "Unit drop-ins: none reported"
fi

if [[ "$ACTIVE_STATE" != "active" || ! "$MAIN_PID" =~ ^[1-9][0-9]*$ || ! -d "/proc/$MAIN_PID" ]]; then
  echo "ERROR: Staging API service is not active with a readable main process."
  exit 1
fi

PROCESS_CWD="$(readlink -f "/proc/$MAIN_PID/cwd" 2>/dev/null || true)"
PROCESS_EXE="$(readlink -f "/proc/$MAIN_PID/exe" 2>/dev/null || true)"
printf 'Process cwd:  %s\n' "${PROCESS_CWD:-<unavailable>}"
printf 'Process exe:  %s\n' "${PROCESS_EXE:-<unavailable>}"

API_SLOT="OTHER"
case "$PROCESS_CWD" in
  /var/www/persoona-staging/back-end)
    API_SLOT="LIVE"
    ;;
  /var/www/persoona-staging-candidate/back-end)
    API_SLOT="CANDIDATE"
    ;;
  /var/www/persoona-staging-releases/*/back-end)
    API_SLOT="RELEASE"
    ;;
esac
printf 'API serving slot: %s\n' "$API_SLOT"
if [[ "$API_SLOT" == "RELEASE" ]]; then
  printf 'API serving immutable release SHA: %s\n' "$ACTIVE_RELEASE_SHA"
fi

PROCESS_CWD_MATCHES_CHECKOUT=false
if [[ -n "$PROCESS_CWD" && "$PROCESS_CWD" == "$APP_DIR_REAL"/* ]]; then
  PROCESS_CWD_MATCHES_CHECKOUT=true
  echo "Process cwd is inside the selected Staging checkout."
else
  if [[ "$EXPECT_PROCESS_CWD_INSIDE" == "false" ]]; then
    echo "INFO: Process cwd is outside the selected Candidate checkout (expected for non-activated Candidate inspection)."
  else
    echo "WARNING: Process cwd is not inside the configured Staging checkout."
    failures=$((failures + 1))
  fi
fi

section "Live Staging source checkout (metadata only; local paths and contents hidden)"
if [[ -d "$LIVE_ROOT" ]]; then
  LIVE_ROOT_REAL="$(readlink -f "$LIVE_ROOT" 2>/dev/null || true)"
  if [[ -n "$LIVE_ROOT_REAL" && -d "$LIVE_ROOT_REAL" ]]; then
    printf 'Live root: %s\n' "$LIVE_ROOT_REAL"
    if git -C "$LIVE_ROOT_REAL" rev-parse --show-toplevel >/dev/null 2>&1; then
      printf 'Live Git SHA: %s\n' "$(git -C "$LIVE_ROOT_REAL" rev-parse HEAD)"
      printf 'Live branch:  %s\n' "$(git -C "$LIVE_ROOT_REAL" branch --show-current)"
      live_status="$(git -C "$LIVE_ROOT_REAL" status --porcelain=v1 --untracked-files=all)"
      if [[ -z "$live_status" ]]; then
        echo "Live working tree: clean"
      else
        live_status_counts="$(printf '%s\n' "$live_status" | awk '
          substr($0, 1, 2) == "??" { untracked++ ; next }
          { tracked++ }
          END { printf "%d %d\n", tracked, untracked }
        ')"
        read -r live_tracked_entries live_untracked_entries <<< "$live_status_counts"
        printf 'Live working tree: DIRTY (tracked entries %s; untracked paths %s; names and contents withheld)\n' \
          "$live_tracked_entries" "$live_untracked_entries"
      fi
    else
      echo "Live checkout metadata: configured root is not a Git worktree."
    fi
    if [[ -n "$PROCESS_CWD" && ( "$PROCESS_CWD" == "$LIVE_ROOT_REAL" || "$PROCESS_CWD" == "$LIVE_ROOT_REAL"/* ) ]]; then
      echo "Process cwd is inside the configured Live Staging root."
    else
      echo "Process cwd is outside the configured Live Staging root."
    fi
  else
    echo "Live checkout metadata: root could not be resolved."
  fi
else
  echo "Live checkout metadata: configured Live root is missing."
fi

section "Effective process environment (strict allowlist; secrets are never read or printed)"
if [[ ! -r "/proc/$MAIN_PID/environ" ]]; then
  echo "ERROR: Cannot read the service process environment as the current user."
  echo "Re-run with sudo: sudo STAGING_APP_DIR='$APP_DIR_REAL' STAGING_API_SERVICE='$SERVICE' bash .github/scripts/inspect-staging-runtime.sh"
  exit 2
fi

read_runtime_env() {
  local key="$1"
  tr '\0' '\n' < "/proc/$MAIN_PID/environ" |
    awk -v key="$key" 'index($0, key "=") == 1 { sub(/^[^=]*=/, ""); print; found=1 } END { if (!found) print "__UNSET__" }'
}

check_runtime_env() {
  local key="$1"
  local expected="$2"
  local actual
  actual="$(read_runtime_env "$key")"
  if [[ "$actual" == "$expected" ]]; then
    printf 'PASS %-34s %s\n' "$key" "$actual"
  else
    if [[ "$actual" == "__UNSET__" ]]; then
      printf 'FAIL %-34s actual=<unset> expected=%s\n' "$key" "$expected"
    else
      printf 'FAIL %-34s actual=<different; value redacted> expected=%s\n' "$key" "$expected"
    fi
    failures=$((failures + 1))
  fi
}

check_payment_encryption_key() {
  local encoded decoded_size canonical
  encoded="$(read_runtime_env PAYMENT_SETTINGS_ENCRYPTION_KEY)"
  if [[ "$encoded" == "__UNSET__" || -z "$encoded" ]]; then
    echo "FAIL PAYMENT_SETTINGS_ENCRYPTION_KEY is missing (secret value redacted)."
    failures=$((failures + 1))
    return
  fi
  if [[ ! "$encoded" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
    echo "FAIL PAYMENT_SETTINGS_ENCRYPTION_KEY is not canonical Base64 for 32 bytes (secret value redacted)."
    failures=$((failures + 1))
    return
  fi
  if ! decoded_size="$(printf '%s' "$encoded" | base64 --decode 2>/dev/null | wc -c | tr -d '[:space:]')"; then
    echo "FAIL PAYMENT_SETTINGS_ENCRYPTION_KEY could not be decoded (secret value redacted)."
    failures=$((failures + 1))
    return
  fi
  if ! canonical="$(printf '%s' "$encoded" | base64 --decode 2>/dev/null | base64 | tr -d '\r\n')"; then
    echo "FAIL PAYMENT_SETTINGS_ENCRYPTION_KEY could not be validated (secret value redacted)."
    failures=$((failures + 1))
    return
  fi
  if [[ "$decoded_size" == "32" && "$canonical" == "$encoded" ]]; then
    echo "PASS PAYMENT_SETTINGS_ENCRYPTION_KEY is a valid 32-byte Base64 key (value redacted)."
  else
    echo "FAIL PAYMENT_SETTINGS_ENCRYPTION_KEY must decode to exactly 32 bytes (secret value redacted)."
    failures=$((failures + 1))
  fi
}

check_runtime_env NODE_ENV "production"
check_runtime_env STAGING_ENVIRONMENT "true"
check_runtime_env PORT "5001"
check_runtime_env FRONTEND_URL "https://staging.persoona.ir"
check_runtime_env FRONTEND_ORIGINS "https://staging.persoona.ir"
check_runtime_env ZARINPAL_SANDBOX "true"
check_runtime_env ZARINPAL_LIVE_PAYMENTS_ALLOWED "false"
check_runtime_env PAYMENT_CALLBACK_URL "https://staging-api.persoona.ir/api/payments/callback"
check_payment_encryption_key

section "Nginx Sitemap and Cache policy (sanitized directives only)"
NGINX_INSPECTOR="$(dirname -- "${BASH_SOURCE[0]}")/inspect-staging-nginx-sitemap.sh"
if [[ -f "$NGINX_INSPECTOR" ]]; then
  if bash "$NGINX_INSPECTOR"; then
    echo "PASS: Staging API Nginx inspection completed."
  else
    echo "FAIL: Staging API Nginx configuration could not be inspected."
    failures=$((failures + 1))
  fi
  FRONTEND_NGINX_REPORT="$(mktemp "${TMPDIR:-/tmp}/persoona-staging-web-root.XXXXXX")"
  if STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$NGINX_INSPECTOR" >"$FRONTEND_NGINX_REPORT" 2>&1; then
    cat "$FRONTEND_NGINX_REPORT"
    echo "PASS: Staging frontend Nginx inspection completed."
    NGINX_WEB_ROOT="$(awk '$1 == "root" { gsub(/;$/, "", $2); print $2 }' "$FRONTEND_NGINX_REPORT" | tail -n 1)"
    WEB_SLOT="OTHER"
    case "$NGINX_WEB_ROOT" in
      /var/www/persoona-staging/front-end/dist) WEB_SLOT="LIVE" ;;
      /var/www/persoona-staging-candidate/front-end/dist) WEB_SLOT="CANDIDATE" ;;
    esac
    printf 'Web serving slot: %s\n' "$WEB_SLOT"
    if [[ "$API_SLOT" != "OTHER" && "$WEB_SLOT" != "OTHER" ]]; then
      printf 'Serving topology: API=%s; WEB=%s\n' "$API_SLOT" "$WEB_SLOT"
      if [[ "$API_SLOT" != "$WEB_SLOT" ]]; then
        echo "INFO: API and Web are on different fixed slots; fixed-slot refresh/migration markers must remain blocked until the immutable release transition is implemented."
      fi
    else
      echo "INFO: Staging API/Web serving slot could not be mapped to the approved fixed roots."
    fi
  else
    cat "$FRONTEND_NGINX_REPORT"
    echo "FAIL: Staging frontend Nginx configuration could not be inspected."
    failures=$((failures + 1))
  fi
  rm -f -- "$FRONTEND_NGINX_REPORT"
else
  echo "ERROR: Nginx diagnostic helper is missing: $NGINX_INSPECTOR"
  failures=$((failures + 1))
fi

section "Persistent upload and frontend build footprints (metadata only)"
DATA_INSPECTOR="$(dirname -- "${BASH_SOURCE[0]}")/inspect-staging-data.sh"
if [[ -f "$DATA_INSPECTOR" ]]; then
  if bash "$DATA_INSPECTOR"; then
    echo "PASS: Staging asset inventory completed."
  else
    echo "FAIL: One or more upload or frontend dist roots need review."
    failures=$((failures + 1))
  fi
else
  echo "ERROR: Asset inventory helper is missing: $DATA_INSPECTOR"
  failures=$((failures + 1))
fi

section "Persistent upload path mapping and service-account access (read-only)"
MAPPING_INSPECTOR="$(dirname -- "${BASH_SOURCE[0]}")/inspect-staging-upload-mapping.sh"
if [[ -f "$MAPPING_INSPECTOR" ]]; then
  if STAGING_LIVE_UPLOAD_ROOT="$LIVE_ROOT/back-end/public/uploads" \
     STAGING_CANDIDATE_UPLOAD_ROOT="${STAGING_CANDIDATE_ROOT:-/var/www/persoona-staging-candidate}/back-end/public/uploads" \
     STAGING_SERVICE_USER="${STAGING_SERVICE_USER:-deploy}" \
     bash "$MAPPING_INSPECTOR"; then
    echo "PASS: persistent upload path mapping inspection completed."
  else
    echo "FAIL: persistent upload mapping or service-account access needs review."
    failures=$((failures + 1))
  fi
else
  echo "ERROR: Upload mapping helper is missing: $MAPPING_INSPECTOR"
  failures=$((failures + 1))
fi

section "Staging database identity and migration history (read-only; active API release source)"
DATABASE_INSPECTOR="$(dirname -- "${BASH_SOURCE[0]}")/inspect-staging-database.mjs"
DATABASE_APP_DIR=""
DATABASE_RELEASE_SHA=""
case "$PROCESS_CWD" in
  /var/www/persoona-staging/back-end)
    DATABASE_APP_DIR="/var/www/persoona-staging"
    ;;
  /var/www/persoona-staging-candidate/back-end)
    DATABASE_APP_DIR="/var/www/persoona-staging-candidate"
    ;;
  /var/www/persoona-staging-releases/*/back-end)
    candidate_release_sha="${PROCESS_CWD#/var/www/persoona-staging-releases/}"
    candidate_release_sha="${candidate_release_sha%/back-end}"
    if [[ "$candidate_release_sha" =~ ^[0-9a-f]{40}$ ]]; then
      DATABASE_RELEASE_SHA="$candidate_release_sha"
      DATABASE_APP_DIR="/var/www/persoona-staging-releases/$DATABASE_RELEASE_SHA"
    fi
    ;;
esac
if [[ -n "$DATABASE_APP_DIR" && -d "$DATABASE_APP_DIR" && ! -L "$DATABASE_APP_DIR" &&
      "$(readlink -f "$DATABASE_APP_DIR")" == "$DATABASE_APP_DIR" &&
      -d "$DATABASE_APP_DIR/back-end/prisma/migrations" ]]; then
  if [[ -n "$DATABASE_RELEASE_SHA" ]]; then
    printf 'Migration source: immutable active Release %s\n' "$DATABASE_RELEASE_SHA"
  else
    printf 'Migration source: active process checkout (%s)\n' "${DATABASE_APP_DIR##*/}"
  fi
  if STAGING_APP_DIR="$DATABASE_APP_DIR" STAGING_API_SERVICE="$SERVICE" node "$DATABASE_INSPECTOR"; then
    echo "PASS: active API release migration history was inspected read-only."
  else
    echo "FAIL: active API release database identity or migration history needs review."
    failures=$((failures + 1))
  fi
else
  echo "BLOCKED: active API process CWD does not map to an approved application source; Candidate migrations were not compared with the live database."
  failures=$((failures + 1))
fi

section "Staging operational capability audit (read-only)"
OPS_ACCESS_INSPECTOR="$(dirname "$0")/inspect-staging-operations-access.sh"
if [[ -f "$OPS_ACCESS_INSPECTOR" ]]; then
  if bash "$OPS_ACCESS_INSPECTOR"; then
    echo "PASS: Staging operational capability audit completed."
  else
    echo "FAIL: Staging operational capability audit could not complete."
    failures=$((failures + 1))
  fi
else
  echo "ERROR: Operational capability helper is missing: $OPS_ACCESS_INSPECTOR"
  failures=$((failures + 1))
fi

section "Result"
if (( failures == 0 )); then
  echo "PASS: selected checkout metadata and allowlisted Staging runtime values match the documented expectations."
  if [[ "$PROCESS_CWD_MATCHES_CHECKOUT" == "false" ]]; then
    echo "NOTE: the active service is NOT using this selected Candidate checkout; this diagnostic does not activate or deploy it."
  fi
  echo "NOTE: Git metadata does not cryptographically prove which JavaScript files are already loaded in memory."
  exit 0
fi

printf 'BLOCKED: %s check(s) need investigation. No files, services, or environment settings were changed.\n' "$failures"
exit 1
