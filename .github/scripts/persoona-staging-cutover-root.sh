#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly EXPECTED_CALLER="deploy"
readonly SERVICE="persoona-staging-api.service"
readonly SYSTEMD_UNIT="/etc/systemd/system/persoona-staging-api.service"
readonly DROPIN_DIR="/etc/systemd/system/persoona-staging-api.service.d"
readonly DROPIN_FILE="$DROPIN_DIR/99-persoona-staging-candidate.conf"
readonly NGINX_CONFIG="/etc/nginx/conf.d/persoona-staging.conf"
readonly NGINX_BIN="/usr/sbin/nginx"
readonly SYSTEMCTL_BIN="/usr/bin/systemctl"
readonly RUNUSER_BIN="/usr/sbin/runuser"
readonly CURL_BIN="/usr/bin/curl"
readonly NODE_BIN="/usr/bin/node"
readonly PYTHON_BIN="/usr/bin/python3"
readonly CANDIDATE_ROOT="/var/www/persoona-staging-candidate"
readonly LIVE_ROOT="/var/www/persoona-staging"
readonly CANDIDATE_BACKEND="$CANDIDATE_ROOT/back-end"
readonly LIVE_BACKEND="$LIVE_ROOT/back-end"
readonly LIVE_FRONTEND="$LIVE_ROOT/front-end"
readonly LIVE_FRONTEND_DIST="$LIVE_FRONTEND/dist"
readonly FRONTEND_NEXT_DIST="$LIVE_FRONTEND/.persoona-candidate-dist-next"
readonly CANDIDATE_FRONTEND="$CANDIDATE_ROOT/front-end"
readonly CANDIDATE_DIST="$CANDIDATE_FRONTEND/dist"
readonly CANDIDATE_UPLOADS="$CANDIDATE_BACKEND/public/uploads"
readonly LIVE_UPLOADS="$LIVE_BACKEND/public/uploads"
readonly PRESERVED_UPLOADS="$CANDIDATE_BACKEND/public/uploads-preserved"
readonly EXPECTED_CANDIDATE_HEAD="c700625f4f9eb380d8e45220654ca9921540b726"
readonly EXPECTED_VITE_BLOB_SHA="1af173c94e1fe9f127d6896172eda8b56964daf7"
readonly EXPECTED_BUILD_SOURCE_SHA="a024a9283808f09a8b2f58b1c09dc51d437cafb6"
readonly EXPECTED_OLD_FRONTEND_ROOT="$LIVE_ROOT/front-end/dist"
readonly EXPECTED_BACKEND_ROOT_TEXT="Backend is working!"
readonly BACKUP_VERIFY_SCRIPT="/usr/local/libexec/persoona-staging/verify-staging-backup.mjs"
readonly RESTORE_EVIDENCE_SCRIPT="/usr/local/libexec/persoona-staging/verify-staging-restore-evidence.mjs"
readonly PRIVATE_FILE_IO_HELPER="/usr/local/libexec/persoona-staging/private-file-io.mjs"
readonly NGINX_ROOT_HELPER="/usr/local/libexec/persoona-staging/nginx-staging-root.py"
readonly FRONTEND_SWAP_HELPER="/usr/local/libexec/persoona-staging/staging-frontend-swap-root.py"
readonly ROLLBACK_ROOT="/var/backups/persoona-staging-cutover"

fail() {
  printf 'STAGING_CUTOVER=FAIL; %s\n' "$1" >&2
  exit 1
}

secure_root_file() {
  local file="$1" mode owner
  [[ -f "$file" && ! -L "$file" ]] || return 1
  owner="$(stat -c '%u' -- "$file" 2>/dev/null || true)"
  mode="$(stat -c '%a' -- "$file" 2>/dev/null || true)"
  [[ "$owner" == "0" && "$mode" =~ ^[0-7]{3,4}$ ]] || return 1
  (( (8#$mode & 0022) == 0 ))
}

require_root_file() {
  secure_root_file "$1" || fail "a root-owned protected helper or configuration file is missing or writable."
}

[[ "$EUID" -eq 0 ]] || fail "run only through the restricted sudo wrapper."
[[ "${SUDO_USER:-}" == "$EXPECTED_CALLER" ]] || fail "only the dedicated deploy account may invoke this wrapper."
[[ "$#" -eq 0 ]] || fail "arguments are not accepted."
[[ -f "$0" && ! -L "$0" ]] || fail "the installed wrapper path is unsafe."
require_root_file "$0"

exec 9>/run/lock/persoona-staging-cutover.lock
/usr/bin/flock -n 9 || fail "another Staging cutover operation is running."

for required in "$SYSTEMCTL_BIN" "$NGINX_BIN" "$RUNUSER_BIN" "$CURL_BIN" "$NODE_BIN" "$PYTHON_BIN" /usr/bin/sha256sum /usr/bin/tar /usr/bin/find /usr/bin/cp /usr/bin/chown /usr/bin/chmod; do
  [[ -x "$required" ]] || fail "a required fixed-path system utility is unavailable."
done
require_root_file "$BACKUP_VERIFY_SCRIPT"
require_root_file "$RESTORE_EVIDENCE_SCRIPT"
require_root_file "$PRIVATE_FILE_IO_HELPER"
require_root_file "$NGINX_ROOT_HELPER"
require_root_file "$FRONTEND_SWAP_HELPER"

[[ "$CANDIDATE_ROOT" != "/var/www/persoona" && "$LIVE_ROOT" != "/var/www/persoona" ]] ||
  fail "a Production path was detected in the fixed Staging configuration."

for directory in "$CANDIDATE_ROOT" "$LIVE_ROOT" "$CANDIDATE_BACKEND" "$LIVE_BACKEND" "$CANDIDATE_FRONTEND" "$CANDIDATE_DIST" "$LIVE_FRONTEND" "$LIVE_FRONTEND_DIST"; do
  [[ -d "$directory" && ! -L "$directory" ]] || fail "a required Staging directory is missing or symbolic."
  [[ "$(readlink -f -- "$directory")" == "$directory" ]] || fail "a Staging directory resolves outside its approved path."
done
[[ -f "$SYSTEMD_UNIT" && ! -L "$SYSTEMD_UNIT" ]] || fail "the fixed Staging systemd unit is missing or symbolic."
[[ -f "$NGINX_CONFIG" && ! -L "$NGINX_CONFIG" ]] || fail "the fixed Staging Nginx config is missing or symbolic."
require_root_file "$SYSTEMD_UNIT"
require_root_file "$NGINX_CONFIG"

IFS=: read -r DEPLOY_USER _ DEPLOY_UID _ _ DEPLOY_HOME _ < <(getent passwd "$EXPECTED_CALLER")
[[ "$DEPLOY_USER" == "$EXPECTED_CALLER" && "$DEPLOY_UID" =~ ^[1-9][0-9]*$ && "$DEPLOY_HOME" == /* ]] ||
  fail "the dedicated Staging deploy account could not be resolved."
readonly DEPLOY_BACKUP_ROOT="$DEPLOY_HOME/persoona-staging-backups"
[[ -d "$DEPLOY_BACKUP_ROOT" && ! -L "$DEPLOY_BACKUP_ROOT" ]] ||
  fail "the protected Staging backup root is missing or symbolic."
[[ "$(stat -c '%u:%a' "$DEPLOY_BACKUP_ROOT")" == "$DEPLOY_UID:700" ]] ||
  fail "the protected Staging backup root is not private to deploy."

TMP_ROOT="$(mktemp -d /run/persoona-staging-cutover.XXXXXX)"
chmod 700 "$TMP_ROOT"
BACKUP_DIR=""
CUTOVER_STARTED=0
FRONTEND_SWAP_COMPLETED=0
OLD_INDEX_SHA=""
CANDIDATE_INDEX_SHA=""
DROPIN_CHANGE_ATTEMPTED=0
DROPIN_WAS_PRESENT=false

cleanup() {
  local status="$1"
  rm -rf -- "$TMP_ROOT"
  if [[ "$status" -eq 0 ]]; then
    echo "STAGING_CUTOVER=PASS; Candidate API and frontend content are active on Staging (Nginx config unchanged)."
    echo "STAGING_ONLY=PASS; Production service, database, paths and configuration were not targeted."
    echo "ROLLBACK_SNAPSHOT=$BACKUP_DIR"
  else
    echo "STAGING_CUTOVER=FAIL; no success was reported."
  fi
}

rollback() {
  local rollback_ok=true restored=false pid cwd active body served_index nginx_state
  set +e
  if [[ -n "$BACKUP_DIR" && -d "$BACKUP_DIR" ]]; then
    if [[ "$FRONTEND_SWAP_COMPLETED" -eq 1 ]]; then
      if "$PYTHON_BIN" "$FRONTEND_SWAP_HELPER" rollback "$OLD_INDEX_SHA" "$CANDIDATE_INDEX_SHA" >/dev/null 2>&1; then
        FRONTEND_SWAP_COMPLETED=0
      else
        rollback_ok=false
      fi
    elif [[ -n "$OLD_INDEX_SHA" && -n "$CANDIDATE_INDEX_SHA" ]]; then
      "$PYTHON_BIN" "$FRONTEND_SWAP_HELPER" discard "$OLD_INDEX_SHA" "$CANDIDATE_INDEX_SHA" >/dev/null 2>&1 || rollback_ok=false
    fi

    if [[ "$DROPIN_CHANGE_ATTEMPTED" -eq 1 ]]; then
      if [[ "$DROPIN_WAS_PRESENT" == "true" ]]; then
        /usr/bin/rm -rf -- "$DROPIN_DIR"
        /usr/bin/tar -xzf "$BACKUP_DIR/systemd-dropins.tar.gz" -C /etc/systemd/system || rollback_ok=false
      else
        /usr/bin/rm -rf -- "$DROPIN_DIR"
      fi
      "$SYSTEMCTL_BIN" daemon-reload >/dev/null 2>&1 || rollback_ok=false
      "$SYSTEMCTL_BIN" restart "$SERVICE" >/dev/null 2>&1 || rollback_ok=false
    fi

    for _ in $(seq 1 30); do
      active="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
      pid="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
      cwd=""
      [[ "$pid" =~ ^[1-9][0-9]*$ ]] && cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
      if [[ "$active" == "active" && "$cwd" == "$LIVE_BACKEND" ]]; then
        restored=true
        break
      fi
      sleep 1
    done
    [[ "$restored" == "true" ]] || rollback_ok=false

    if [[ "$restored" == "true" ]]; then
      served_index="$("$CURL_BIN" --fail --silent --show-error --max-time 20 \
        --resolve "staging.persoona.ir:443:127.0.0.1" \
        -H "Accept-Encoding: identity" -o "$TMP_ROOT/rollback-served-index.html" \
        https://staging.persoona.ir/ 2>/dev/null && /usr/bin/sha256sum "$TMP_ROOT/rollback-served-index.html" | awk '{print $1}')"
      [[ "$served_index" == "$OLD_INDEX_SHA" ]] || rollback_ok=false
      ROLLBACK_API_HTTP_READY=false
      for _ in $(seq 1 30); do
        body="$("$CURL_BIN" --silent --show-error --connect-timeout 2 --max-time 5 \
          --resolve "staging-api.persoona.ir:443:127.0.0.1" \
          https://staging-api.persoona.ir/ 2>"$TMP_ROOT/rollback-api-error.txt" || true)"
        if [[ "$body" == "$EXPECTED_BACKEND_ROOT_TEXT" ]]; then
          ROLLBACK_API_HTTP_READY=true
          break
        fi
        sleep 1
      done
      if [[ "$ROLLBACK_API_HTTP_READY" != "true" ]]; then
        cp -- "$TMP_ROOT/rollback-api-error.txt" "$BACKUP_DIR/rollback-api-health-error.txt" 2>/dev/null || true
        chmod 600 "$BACKUP_DIR/rollback-api-health-error.txt" 2>/dev/null || true
        rollback_ok=false
      fi
      nginx_state="$("$PYTHON_BIN" "$NGINX_ROOT_HELPER" --inspect 2>/dev/null || true)"
      [[ "$nginx_state" == "NGINX_STAGING_FRONTEND_ROOT=LIVE" ]] || rollback_ok=false
    fi
  else
    rollback_ok=false
  fi
  if [[ "$rollback_ok" == "true" ]]; then
    echo "STAGING_CUTOVER_ROLLBACK=PASS; original Staging API and frontend restored without Nginx reload." >&2
  else
    echo "STAGING_CUTOVER_ROLLBACK=BLOCKED; administrator review is required. Rollback snapshot retained at $BACKUP_DIR." >&2
  fi
  set -e
  [[ "$rollback_ok" == "true" ]]
}

on_exit() {
  local status=$?
  trap - EXIT
  if [[ "$status" -ne 0 && "$CUTOVER_STARTED" -eq 1 ]]; then
    if ! rollback; then
      echo "STAGING_CUTOVER=CRITICAL; automatic rollback needs administrator review." >&2
    fi
  fi
  cleanup "$status"
  exit "$status"
}
trap on_exit EXIT

# Verify the existing Staging-only backup and isolated PostgreSQL restore evidence.
BACKUP_REPORT="$TMP_ROOT/backup-verification.txt"
if ! "$RUNUSER_BIN" -u "$EXPECTED_CALLER" -- env HOME="$DEPLOY_HOME" "$NODE_BIN" "$BACKUP_VERIFY_SCRIPT" >"$BACKUP_REPORT" 2>&1; then
  fail "the protected Staging backup did not pass its full checksum and upload restore verification."
fi
grep -qx "BACKUP_VERIFY_STATUS=PASS" "$BACKUP_REPORT" || fail "the latest Staging backup was not verified."
LATEST_BACKUP="$(find "$DEPLOY_BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'persoona-staging-backup-*' -printf '%T@ %p\n' | sort -nr | head -n 1 | cut -d' ' -f2-)"
[[ -n "$LATEST_BACKUP" && "$(dirname "$LATEST_BACKUP")" == "$DEPLOY_BACKUP_ROOT" ]] ||
  fail "the latest protected Staging backup directory could not be resolved."
if ! "$RUNUSER_BIN" -u "$EXPECTED_CALLER" -- env HOME="$DEPLOY_HOME" "$NODE_BIN" "$RESTORE_EVIDENCE_SCRIPT" "$LATEST_BACKUP" >"$TMP_ROOT/restore-evidence.txt" 2>&1; then
  fail "the isolated PostgreSQL restore evidence is missing, stale or invalid."
fi
grep -qx "DATABASE_RESTORE_EVIDENCE=PASS" "$TMP_ROOT/restore-evidence.txt" ||
  fail "the isolated PostgreSQL restore evidence did not pass."

# Candidate checkout, exact Vite configuration and prebuilt Sandbox checkout are pinned.
CANDIDATE_HEAD="$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)"
[[ "$CANDIDATE_HEAD" == "$EXPECTED_CANDIDATE_HEAD" ]] ||
  fail "Candidate checkout differs from the independently inspected Staging baseline."
VITE_SHA="$(git -C "$CANDIDATE_ROOT" hash-object -- "$CANDIDATE_FRONTEND/vite.config.js" 2>/dev/null || true)"
[[ "$VITE_SHA" == "$EXPECTED_VITE_BLOB_SHA" ]] ||
  fail "Candidate Vite configuration differs from the SHA-pinned Staging build."
[[ -s "$CANDIDATE_DIST/index.html" && -s "$CANDIDATE_DIST/persoona-staging-build.json" ]] ||
  fail "Candidate frontend build metadata or index is missing."
"$NODE_BIN" -e '
const fs = require("node:fs");
const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (m.schemaVersion !== 1 || m.environment !== "STAGING" ||
    m.sourceCommit !== process.argv[2] || m.viteConfigBlobSha !== process.argv[3] ||
    m.apiOrigin !== "https://staging-api.persoona.ir/api" ||
    m.siteOrigin !== "https://staging.persoona.ir" ||
    m.paymentFlowReady !== true || m.serverLivePaymentsAllowed !== false) process.exit(1);
' "$CANDIDATE_DIST/persoona-staging-build.json" "$EXPECTED_BUILD_SOURCE_SHA" "$EXPECTED_VITE_BLOB_SHA" ||
  fail "Candidate frontend build metadata does not match the approved Staging Sandbox build."
[[ -d "$CANDIDATE_DIST/assets" ]] || fail "Candidate frontend assets directory is missing."
ASSET_COUNT="$(find "$CANDIDATE_DIST/assets" -type f | wc -l | tr -d '[:space:]')"
[[ "$ASSET_COUNT" =~ ^[0-9]+$ && "$ASSET_COUNT" -gt 0 ]] || fail "Candidate frontend build has no assets."

[[ -L "$CANDIDATE_UPLOADS" && "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "Candidate uploads is not mapped to the approved persistent Staging upload store."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "Candidate uploads does not resolve to the approved Live Staging upload store."
[[ -d "$PRESERVED_UPLOADS" && ! -L "$PRESERVED_UPLOADS" ]] ||
  fail "the original Candidate upload snapshot is not preserved."
mapfile -t PRESERVED_NAMES < <(find "$PRESERVED_UPLOADS" -mindepth 1 -maxdepth 1 -type d -printf '%f\n')
[[ "${#PRESERVED_NAMES[@]}" -eq 1 && "${PRESERVED_NAMES[0]}" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$ ]] ||
  fail "the preserved Candidate upload snapshot path is ambiguous."
PRESERVED_SOURCE="$PRESERVED_UPLOADS/${PRESERVED_NAMES[0]}/uploads"
[[ -d "$PRESERVED_SOURCE" && ! -L "$PRESERVED_SOURCE" ]] || fail "the preserved Candidate upload directory is missing."
PRESERVED_COUNT="$(find "$PRESERVED_SOURCE" -type f | wc -l | tr -d '[:space:]')"
[[ "$PRESERVED_COUNT" == "30" ]] || fail "the preserved Candidate upload count differs from the verified snapshot."
if find "$PRESERVED_SOURCE" -type l -print -quit | grep -q .; then
  fail "the preserved Candidate upload snapshot contains a symbolic link."
fi

# Confirm the currently active Staging service is the old Live checkout and is safely isolated.
ACTIVE_STATE="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=ActiveState --value)"
MAIN_PID="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=MainPID --value)"
CURRENT_USER="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=User --value)"
CURRENT_FRAGMENT="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=FragmentPath --value)"
CURRENT_WORKDIR="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=WorkingDirectory --value)"
[[ "$ACTIVE_STATE" == "active" && "$MAIN_PID" =~ ^[1-9][0-9]*$ ]] ||
  fail "the current Staging API service is not active."
[[ "$CURRENT_USER" == "deploy" && "$CURRENT_FRAGMENT" == "$SYSTEMD_UNIT" && "$CURRENT_WORKDIR" == "$LIVE_BACKEND" ]] ||
  fail "the current Staging API systemd identity or working directory differs from the inspected Live Staging state."
[[ "$(readlink -f "/proc/$MAIN_PID/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API process is not running from the old Live backend."
[[ "$(stat -c '%U' "/proc/$MAIN_PID" 2>/dev/null || true)" == "deploy" ]] ||
  fail "the active Staging API process is not owned by deploy."
for variable in \
  "NODE_ENV=production" \
  "STAGING_ENVIRONMENT=true" \
  "PORT=5001" \
  "ZARINPAL_SANDBOX=true" \
  "ZARINPAL_LIVE_PAYMENTS_ALLOWED=false" \
  "PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback"; do
  tr '\0' '\n' < "/proc/$MAIN_PID/environ" | grep -Fxq -- "$variable" ||
    fail "the active Staging API environment does not match its approved isolated configuration."
done

# Inspect Nginx read-only. The configured Staging document-root remains unchanged;
# only the contents of that fixed path are atomically exchanged below.
NGINX_DUMP="$TMP_ROOT/nginx-effective-config.txt"
if ! "$NGINX_BIN" -T >"$NGINX_DUMP" 2>"$TMP_ROOT/nginx-dump-error.txt"; then
  fail "the effective Nginx configuration could not be inspected."
fi
grep -Fqx "# configuration file $NGINX_CONFIG:" "$NGINX_DUMP" ||
  fail "the expected Staging Nginx file is not included in the active configuration."
"$PYTHON_BIN" "$NGINX_ROOT_HELPER" --inspect >"$TMP_ROOT/nginx-root-before.txt" ||
  fail "the Staging Nginx vhost root could not be parsed safely."
grep -qx "NGINX_STAGING_FRONTEND_ROOT=LIVE" "$TMP_ROOT/nginx-root-before.txt" ||
  fail "the current Staging Nginx root is not the fixed Live document-root path."

# Preserve root-owned rollback snapshots before changing the service or Nginx.
/usr/bin/install -d -o root -g root -m 0700 "$ROLLBACK_ROOT"
[[ -d "$ROLLBACK_ROOT" && ! -L "$ROLLBACK_ROOT" && "$(stat -c '%u:%a' "$ROLLBACK_ROOT")" == "0:700" ]] ||
  fail "the root-only rollback directory is unsafe."
BACKUP_NAME="$(date -u +%Y%m%dT%H%M%SZ)-$$"
BACKUP_DIR="$ROLLBACK_ROOT/$BACKUP_NAME"
mkdir -- "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cp -a -- "$SYSTEMD_UNIT" "$BACKUP_DIR/systemd-unit"
if [[ -e "$DROPIN_DIR" ]]; then
  [[ -d "$DROPIN_DIR" && ! -L "$DROPIN_DIR" ]] || fail "the Staging systemd drop-in path is unsafe."
  if find "$DROPIN_DIR" -type l -print -quit | grep -q .; then
    fail "existing Staging systemd drop-ins contain symbolic links."
  fi
  tar -czf "$BACKUP_DIR/systemd-dropins.tar.gz" -C /etc/systemd/system "$(basename "$DROPIN_DIR")"
  DROPIN_WAS_PRESENT=true
else
  : > "$BACKUP_DIR/systemd-dropins-absent"
  DROPIN_WAS_PRESENT=false
fi
chmod 600 "$BACKUP_DIR/systemd-dropins-absent" 2>/dev/null || true
chmod 600 "$BACKUP_DIR/systemd-dropins.tar.gz" 2>/dev/null || true
PREPARE_OUTPUT="$("$PYTHON_BIN" "$FRONTEND_SWAP_HELPER" prepare)" ||
  fail "the Candidate frontend could not be prepared as an atomic Staging directory exchange."
if [[ "$PREPARE_OUTPUT" =~ ^FRONTEND_PREPARE=PASS\;\ old_index_sha256=([a-f0-9]{64})\;\ candidate_index_sha256=([a-f0-9]{64})$ ]]; then
  OLD_INDEX_SHA="${BASH_REMATCH[1]}"
  CANDIDATE_INDEX_SHA="${BASH_REMATCH[2]}"
else
  fail "the atomic frontend preparation did not return valid SHA-256 fingerprints."
fi
CUTOVER_STARTED=1
# The privileged helper already read and fingerprinted both directory trees
# through no-follow file descriptors; avoid reopening deploy-writable paths here.
printf '%s  %s\n' "$OLD_INDEX_SHA" "$LIVE_FRONTEND_DIST/index.html" > "$BACKUP_DIR/frontend-original-index.sha256"
printf '%s  %s\n' "$CANDIDATE_INDEX_SHA" "$CANDIDATE_DIST/index.html" > "$BACKUP_DIR/frontend-candidate-index.sha256"
chmod 600 "$BACKUP_DIR/frontend-original-index.sha256" "$BACKUP_DIR/frontend-candidate-index.sha256"
cat > "$BACKUP_DIR/manifest.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","candidateHead":"$CANDIDATE_HEAD","viteConfigBlobSha":"$VITE_SHA","oldApiWorkingDirectory":"$CURRENT_WORKDIR","nginxConfigChanged":false,"nginxReloadRequired":false,"nginxDocumentRoot":"$EXPECTED_OLD_FRONTEND_ROOT","frontendRollbackTree":"$FRONTEND_NEXT_DIST","oldFrontendIndexSha256":"$OLD_INDEX_SHA","candidateFrontendIndexSha256":"$CANDIDATE_INDEX_SHA","systemdDropinDirectoryExisted":$DROPIN_WAS_PRESENT}
EOF
chmod 600 "$BACKUP_DIR/manifest.json"
[[ -s "$BACKUP_DIR/systemd-unit" && -s "$BACKUP_DIR/frontend-original-index.sha256" ]] ||
  fail "the Staging rollback snapshots are incomplete."

[[ ! -e "$DROPIN_FILE" ]] || fail "the fixed Candidate systemd drop-in already exists; manual review is required."
CUTOVER_STARTED=1
DROPIN_CHANGE_ATTEMPTED=1
mkdir -p "$DROPIN_DIR"
chmod 755 "$DROPIN_DIR"
cat > "$DROPIN_FILE" <<EOF
[Service]
WorkingDirectory=$CANDIDATE_BACKEND
EOF
chown root:root "$DROPIN_FILE"
chmod 644 "$DROPIN_FILE"

"$SYSTEMCTL_BIN" daemon-reload
"$SYSTEMCTL_BIN" restart "$SERVICE"

# Wait for the Candidate process and verify the backend before switching the frontend vhost.
CANDIDATE_API_READY=false
for _ in $(seq 1 30); do
  NEW_STATE="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
  NEW_PID="$("$SYSTEMCTL_BIN" show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
  NEW_CWD=""
  [[ "$NEW_PID" =~ ^[1-9][0-9]*$ ]] && NEW_CWD="$(readlink -f "/proc/$NEW_PID/cwd" 2>/dev/null || true)"
  if [[ "$NEW_STATE" == "active" && "$NEW_CWD" == "$CANDIDATE_BACKEND" ]]; then
    CANDIDATE_API_READY=true
    break
  fi
  sleep 1
done
[[ "$CANDIDATE_API_READY" == "true" ]] || fail "Candidate API did not become active from the exact Candidate backend directory."

# systemd ActiveState only proves that node was spawned; wait for the real HTTPS
# route and its database-backed Products endpoint to become ready before cutover.
CANDIDATE_API_HTTP_READY=false
API_HTTP_STATUS=""
API_BODY=""
for _ in $(seq 1 30); do
  API_HTTP_STATUS="$("$CURL_BIN" --silent --show-error --connect-timeout 2 --max-time 5 \
    --resolve "staging-api.persoona.ir:443:127.0.0.1" \
    -o "$TMP_ROOT/api-root-response.txt" -w '%{http_code}' \
    https://staging-api.persoona.ir/ 2>"$TMP_ROOT/api-root-error.txt" || true)"
  API_BODY="$(cat "$TMP_ROOT/api-root-response.txt" 2>/dev/null || true)"
  if [[ "$API_HTTP_STATUS" == "200" && "$API_BODY" == "$EXPECTED_BACKEND_ROOT_TEXT" ]]; then
    CANDIDATE_API_HTTP_READY=true
    break
  fi
  sleep 1
done
if [[ "$CANDIDATE_API_HTTP_READY" != "true" ]]; then
  printf 'http_status=%s\\n' "$API_HTTP_STATUS" > "$BACKUP_DIR/candidate-api-root-status.txt"
  cp -- "$TMP_ROOT/api-root-error.txt" "$BACKUP_DIR/candidate-api-root-error.txt" 2>/dev/null || true
  cp -- "$TMP_ROOT/api-root-response.txt" "$BACKUP_DIR/candidate-api-root-response.txt" 2>/dev/null || true
  chmod 600 "$BACKUP_DIR"/candidate-api-root-* 2>/dev/null || true
  fail "Candidate API HTTPS root did not become ready after 30 attempts."
fi

PRODUCTS_API_HTTP_READY=false
PRODUCTS_STATUS=""
for _ in $(seq 1 30); do
  PRODUCTS_STATUS="$("$CURL_BIN" --silent --show-error --connect-timeout 2 --max-time 8 \
    --resolve "staging-api.persoona.ir:443:127.0.0.1" \
    -o "$TMP_ROOT/products.json" -w '%{http_code}' \
    https://staging-api.persoona.ir/api/products 2>"$TMP_ROOT/products-error.txt" || true)"
  if [[ "$PRODUCTS_STATUS" == "200" ]] && \
    "$NODE_BIN" -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"))' "$TMP_ROOT/products.json" >/dev/null 2>&1; then
    PRODUCTS_API_HTTP_READY=true
    break
  fi
  sleep 1
done
if [[ "$PRODUCTS_API_HTTP_READY" != "true" ]]; then
  printf 'http_status=%s\\n' "$PRODUCTS_STATUS" > "$BACKUP_DIR/candidate-products-status.txt"
  cp -- "$TMP_ROOT/products-error.txt" "$BACKUP_DIR/candidate-products-error.txt" 2>/dev/null || true
  cp -- "$TMP_ROOT/products.json" "$BACKUP_DIR/candidate-products-response.json" 2>/dev/null || true
  chmod 600 "$BACKUP_DIR"/candidate-products-* 2>/dev/null || true
  fail "Candidate Products API did not become ready with HTTP 200 and valid JSON after 30 attempts."
fi

# Atomically exchange only the contents under the existing Staging document-root path.
# No Nginx configuration edit, nginx -t, or Nginx reload is performed.
"$PYTHON_BIN" "$FRONTEND_SWAP_HELPER" activate "$OLD_INDEX_SHA" "$CANDIDATE_INDEX_SHA" >"$TMP_ROOT/frontend-swap.txt" ||
  fail "the Staging frontend could not be atomically switched to the Candidate build."
grep -qx "FRONTEND_SWAP=ACTIVE; Nginx document-root path unchanged; no reload performed" "$TMP_ROOT/frontend-swap.txt" ||
  fail "the Staging frontend swap did not return its exact success marker."
FRONTEND_SWAP_COMPLETED=1

# Validate the actual Staging TLS vhosts through loopback Host/SNI and compare served index bytes.
"$CURL_BIN" --fail --silent --show-error --max-time 20 \
  --resolve "staging.persoona.ir:443:127.0.0.1" \
  -H "Accept-Encoding: identity" \
  -o "$TMP_ROOT/served-staging-index.html" \
  https://staging.persoona.ir/ ||
  fail "the Staging frontend did not return HTTP 200 after the atomic static switch."
SERVED_INDEX_SHA="$(/usr/bin/sha256sum "$TMP_ROOT/served-staging-index.html" | awk '{print $1}')"
[[ "$SERVED_INDEX_SHA" == "$CANDIDATE_INDEX_SHA" ]] ||
  fail "the Staging frontend response does not match the Candidate build fingerprint."

API_VHOST_BODY="$("$CURL_BIN" --fail --silent --show-error --max-time 15 \
  --resolve "staging-api.persoona.ir:443:127.0.0.1" \
  https://staging-api.persoona.ir/ 2>"$TMP_ROOT/api-vhost-error.txt")" ||
  fail "the Staging API TLS vhost failed its health check."
[[ "$API_VHOST_BODY" == "$EXPECTED_BACKEND_ROOT_TEXT" ]] ||
  fail "the Staging API TLS vhost did not route to the Candidate API."
API_VHOST_PRODUCTS_STATUS="$("$CURL_BIN" --silent --show-error --max-time 15 \
  --resolve "staging-api.persoona.ir:443:127.0.0.1" \
  -o "$TMP_ROOT/products-vhost.json" -w '%{http_code}' \
  https://staging-api.persoona.ir/api/products 2>"$TMP_ROOT/products-vhost-error.txt")" ||
  fail "Staging API public Products proxy check failed."
[[ "$API_VHOST_PRODUCTS_STATUS" == "200" ]] || fail "Staging Products API proxy did not return HTTP 200."
"$NODE_BIN" -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"))' "$TMP_ROOT/products-vhost.json" ||
  fail "Staging Products API proxy did not return valid JSON."

FINAL_CWD="$(readlink -f "/proc/$NEW_PID/cwd" 2>/dev/null || true)"
FINAL_FRONTEND_STATE="$("$PYTHON_BIN" "$NGINX_ROOT_HELPER" --inspect)"
FINAL_FRONTEND_SHA="$SERVED_INDEX_SHA"
[[ "$FINAL_CWD" == "$CANDIDATE_BACKEND" ]] ||
  fail "final Candidate API process CWD verification failed."
[[ "$FINAL_FRONTEND_STATE" == "NGINX_STAGING_FRONTEND_ROOT=LIVE" ]] ||
  fail "the fixed Staging Nginx document-root path changed unexpectedly."
[[ "$FINAL_FRONTEND_SHA" == "$CANDIDATE_INDEX_SHA" ]] ||
  fail "final Staging frontend contents do not match the Candidate build."

cat > "$BACKUP_DIR/result.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","status":"CUTOVER_PASS","completedAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","apiWorkingDirectory":"$FINAL_CWD","nginxDocumentRoot":"$EXPECTED_OLD_FRONTEND_ROOT","frontendContent":"CANDIDATE","frontendRollbackTree":"$FRONTEND_NEXT_DIST","frontendAssets":$ASSET_COUNT,"productsApiHttpStatus":200,"nginxConfigChanged":false,"nginxReloadPerformed":false,"livePaymentsAllowed":false}
EOF
chmod 600 "$BACKUP_DIR/result.json"
CUTOVER_STARTED=0
exit 0
