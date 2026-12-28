#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly EXPECTED_CALLER="deploy"
readonly CANDIDATE_ROOT="/var/www/persoona-staging-candidate"
readonly LIVE_ROOT="/var/www/persoona-staging"
readonly LIVE_BACKEND="$LIVE_ROOT/back-end"
readonly CANDIDATE_BACKEND="$CANDIDATE_ROOT/back-end"
readonly CANDIDATE_UPLOADS="$CANDIDATE_BACKEND/public/uploads"
readonly LIVE_UPLOADS="$LIVE_BACKEND/public/uploads"
readonly PRESERVED_ROOT="$CANDIDATE_BACKEND/public/uploads-preserved"
readonly VITE_CONFIG="$CANDIDATE_ROOT/front-end/vite.config.js"
readonly SERVICE="persoona-staging-api.service"
readonly EXPECTED_BASE_HEAD="a13e4c5d7f957eec34911e552495717f5167a9fc"
readonly LOCK_FILE="/tmp/persoona-staging-candidate-backend-refresh.lock"

fail() {
  printf 'CANDIDATE_BACKEND_REFRESH=FAIL; %s\n' "$1" >&2
  exit 1
}

[[ "$(id -un)" == "$EXPECTED_CALLER" ]] || fail "the refresh must run as the dedicated Staging deploy account."
[[ "$#" -eq 4 ]] || fail "expected exactly the temporary directory, baseline commit, target commit and target Vite blob SHA."

tmp_remote="$1"
baseline_head="$2"
target_head="$3"
expected_vite_sha="$4"

[[ "$tmp_remote" =~ ^/tmp/persoona-staging-diagnostics\.[A-Za-z0-9]+$ ]] ||
  fail "the remote temporary directory is outside the permitted prefix."
[[ -d "$tmp_remote" && ! -L "$tmp_remote" ]] ||
  fail "the remote temporary directory is missing or unsafe."
[[ "$baseline_head" =~ ^[0-9a-f]{40}$ && "$baseline_head" == "$EXPECTED_BASE_HEAD" ]] ||
  fail "the approved Candidate baseline commit is invalid."
[[ "$target_head" =~ ^[0-9a-f]{40}$ ]] || fail "the target commit SHA is invalid."
[[ "$expected_vite_sha" =~ ^[0-9a-f]{40}$ ]] || fail "the target Vite blob SHA is invalid."

exec 9>"$LOCK_FILE"
flock -n 9 || fail "another Candidate source refresh is running."

for required in git systemctl readlink find diff cmp cp chmod mkdir rm rmdir ln stat sha256sum awk wc tr grep date id flock; do
  command -v "$required" >/dev/null 2>&1 || fail "a required fixed-purpose utility is unavailable."
done

candidate_real="$(readlink -f -- "$CANDIDATE_ROOT" 2>/dev/null || true)"
live_real="$(readlink -f -- "$LIVE_ROOT" 2>/dev/null || true)"
[[ "$candidate_real" == "$CANDIDATE_ROOT" && -d "$candidate_real" && ! -L "$CANDIDATE_ROOT" ]] ||
  fail "the Candidate root is missing, redirected or symbolic."
[[ "$live_real" == "$LIVE_ROOT" && -d "$live_real" && ! -L "$LIVE_ROOT" ]] ||
  fail "the Live Staging root is missing, redirected or symbolic."
[[ "$(readlink -f -- "$CANDIDATE_BACKEND")" == "$CANDIDATE_BACKEND" ]] ||
  fail "the Candidate backend path resolves outside its approved checkout."
[[ "$(readlink -f -- "$LIVE_BACKEND")" == "$LIVE_BACKEND" ]] ||
  fail "the Live Staging backend path resolves outside its approved checkout."

checkout_root="$(git -C "$CANDIDATE_ROOT" rev-parse --show-toplevel 2>/dev/null || true)"
[[ "$checkout_root" == "$CANDIDATE_ROOT" ]] || fail "the Candidate root is not the expected Git worktree."
old_head="$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)"
[[ "$old_head" == "$baseline_head" ]] || fail "Candidate HEAD differs from the independently inspected Staging baseline."
[[ -f "$VITE_CONFIG" && ! -L "$VITE_CONFIG" ]] || fail "the Candidate Vite configuration is missing or symbolic."
current_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")"
[[ "$current_vite_sha" == "$expected_vite_sha" ]] ||
  fail "the existing Candidate Vite overlay does not match the exact target GitHub blob."

[[ -L "$CANDIDATE_UPLOADS" ]] || fail "Candidate uploads is not the expected symbolic link."
[[ "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "Candidate uploads does not point to the exact Live Staging upload path."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" && -d "$LIVE_UPLOADS" && ! -L "$LIVE_UPLOADS" ]] ||
  fail "Candidate uploads do not resolve to the real Live Staging upload directory."

[[ -d "$PRESERVED_ROOT" && ! -L "$PRESERVED_ROOT" ]] || fail "the preserved Candidate upload snapshot is missing or unsafe."
mapfile -t preserved_runs < <(find "$PRESERVED_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort)
[[ "${#preserved_runs[@]}" -eq 1 && "${preserved_runs[0]}" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$ ]] ||
  fail "the preserved Candidate upload snapshot path is ambiguous."
readonly PRESERVED_UPLOADS="$PRESERVED_ROOT/${preserved_runs[0]}/uploads"
[[ -d "$PRESERVED_UPLOADS" && ! -L "$PRESERVED_UPLOADS" ]] || fail "the preserved Candidate upload directory is missing."
[[ "$(find "$PRESERVED_UPLOADS" -type f | wc -l | tr -d '[:space:]')" == "30" ]] ||
  fail "the preserved Candidate snapshot does not contain exactly 30 files."
if find "$PRESERVED_UPLOADS" -type l -print -quit | grep -q .; then
  fail "the preserved Candidate snapshot contains a symbolic link."
fi
if find "$PRESERVED_UPLOADS" ! -type f ! -type d -print -quit | grep -q .; then
  fail "the preserved Candidate snapshot contains a special file."
fi

verify_upload_directory_against_git_tree() {
  local directory="$1"
  local revision="$2"
  local entry metadata git_path mode type object relative file expected actual count=0

  [[ -d "$directory" && ! -L "$directory" ]] || return 1
  while IFS= read -r -d '' entry; do
    metadata="${entry%%nginx_inspector="$tmp_remote/inspect-staging-nginx-sitemap.sh"
bundle="$tmp_remote/candidate-source-update.bundle"
[[ -f "$checker" && ! -L "$checker" ]] || fail "the trusted mapped-worktree checker is missing."
[[ -f "$nginx_inspector" && ! -L "$nginx_inspector" ]] || fail "the read-only Nginx inspector is missing."
[[ -f "$bundle" && ! -L "$bundle" && -s "$bundle" ]] || fail "the exact Candidate source bundle is missing."
chmod 600 "$bundle"

STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the current Candidate mapped-worktree baseline did not pass."

# The current service and Nginx must continue serving the separate Live Staging checkout.
active_state="$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
main_pid="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
service_user="$(systemctl show "$SERVICE" --property=User --value 2>/dev/null || true)"
service_cwd="$(systemctl show "$SERVICE" --property=WorkingDirectory --value 2>/dev/null || true)"
[[ "$active_state" == "active" && "$main_pid" =~ ^[1-9][0-9]*$ ]] ||
  fail "the existing Staging API process cannot be identified as active."
[[ "$service_user" == "deploy" && "$service_cwd" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API unit is not bound to the old Live Staging backend."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active API process is not running from the old Live Staging backend."

nginx_report="$tmp_remote/candidate-refresh-nginx-inspection.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report" 2>&1; then
  fail "the Staging Nginx vhost could not be inspected read-only."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report" ||
  fail "Nginx no longer points to the exact existing Live Staging document root."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report"; then
  fail "the Candidate frontend is already referenced by Nginx; refusing to refresh an active path."
fi

bundle_ref="refs/persoona-staging-refresh/$target_head"
cleanup_bundle_ref() {
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
}
trap cleanup_bundle_ref EXIT
if git -C "$CANDIDATE_ROOT" show-ref --verify --quiet "$bundle_ref"; then
  fail "the Candidate refresh target ref already exists; manual review is required."
fi
git -C "$CANDIDATE_ROOT" bundle verify "$bundle" >/dev/null 2>&1 ||
  fail "the trusted source bundle is invalid or its prerequisite commit is missing."
git -C "$CANDIDATE_ROOT" fetch --quiet "$bundle" "refs/heads/persoona-staging-refresh:refs/persoona-staging-refresh/$target_head" ||
  fail "the exact Candidate source bundle could not be imported."
[[ "$(git -C "$CANDIDATE_ROOT" rev-parse "$bundle_ref^{commit}")" == "$target_head" ]] ||
  fail "the imported Candidate source ref does not resolve to the exact requested commit."
git -C "$CANDIDATE_ROOT" merge-base --is-ancestor "$baseline_head" "$target_head" ||
  fail "the target commit is not a descendant of the independently inspected Candidate baseline."

# Reject dependency or upload-source changes after the exact bundle objects are imported.
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- \
  back-end/package.json back-end/package-lock.json front-end/package.json front-end/package-lock.json; then
  fail "the target commit changes dependency manifests; a separately reviewed dependency refresh is required."
fi
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- back-end/public/uploads; then
  fail "the target commit changes Candidate upload source files; refusing to overwrite the preserved upload mapping."
fi

# Pin the existing local data and generated frontend footprint before changing the inactive checkout.
previous_vite_backup="$tmp_remote/previous-candidate-vite.config.js"
cp -- "$VITE_CONFIG" "$previous_vite_backup"
chmod 600 "$previous_vite_backup"
previous_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$previous_vite_backup")"
[[ "$previous_vite_sha" == "$expected_vite_sha" ]] || fail "the Vite rollback copy failed its blob verification."

frontend_index_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]]; then
  frontend_index_before="$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')"
fi
staging_env_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]]; then
  staging_env_before="$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')"
fi
backend_modules_before=""
if [[ -d "$CANDIDATE_BACKEND/node_modules" && ! -L "$CANDIDATE_BACKEND/node_modules" ]]; then
  backend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules")"
fi
frontend_modules_before=""
if [[ -d "$CANDIDATE_ROOT/front-end/node_modules" && ! -L "$CANDIDATE_ROOT/front-end/node_modules" ]]; then
  frontend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules")"
fi

backup_root="$HOME/persoona-staging-candidate-source-backups"
[[ ! -L "$backup_root" ]] || fail "the private Candidate source backup root is symbolic."
mkdir -p "$backup_root"
chmod 700 "$backup_root"
[[ "$(stat -c '%U:%a' "$backup_root")" == "deploy:700" ]] ||
  fail "the private Candidate source backup root has unsafe ownership or permissions."
backup_name="$(date -u +%Y%m%dT%H%M%SZ)-$$"
backup_dir="$backup_root/$backup_name"
mkdir -- "$backup_dir"
chmod 700 "$backup_dir"
cp -- "$bundle" "$backup_dir/candidate-source-update.bundle"
cp -- "$previous_vite_backup" "$backup_dir/previous-vite.config.js"
chmod 600 "$backup_dir/candidate-source-update.bundle" "$backup_dir/previous-vite.config.js"
cat > "$backup_dir/manifest.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","baselineHead":"$baseline_head","targetHead":"$target_head","previousViteBlobSha":"$previous_vite_sha","targetViteBlobSha":"$expected_vite_sha","candidateUploadsSymlink":"$LIVE_UPLOADS","preservedUploadSnapshot":"$PRESERVED_UPLOADS","liveApiWorkingDirectory":"$LIVE_BACKEND","nginxConfigChanged":false,"apiRestarted":false,"databaseChanged":false,"createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
chmod 600 "$backup_dir/manifest.json"

refresh_started=0
refresh_complete=false

verify_restored_upload_snapshot() {
  local source="$1"
  [[ -d "$source" && ! -L "$source" ]] || return 1
  if find "$source" -type l -print -quit | grep -q .; then return 1; fi
  if find "$source" ! -type f ! -type d -print -quit | grep -q .; then return 1; fi
  [[ "$(find "$source" -type f | wc -l | tr -d '[:space:]')" == "30" ]] || return 1
  diff -qr -- "$source" "$PRESERVED_UPLOADS" >/dev/null
}

remove_restored_upload_snapshot() {
  local source="$1"
  verify_restored_upload_snapshot "$source" ||
    fail "the restored tracked upload directory does not exactly match the preserved 30-file snapshot."
  find "$source" -type f -delete
  find "$source" -depth -type d -empty -delete
  [[ ! -e "$source" && ! -L "$source" ]] || fail "the verified temporary Candidate upload directory could not be removed."
  ln -s "$LIVE_UPLOADS" "$source"
  [[ -L "$source" && "$(readlink -- "$source")" == "$LIVE_UPLOADS" ]] ||
    fail "the Candidate persistent upload symlink could not be restored."
}

rollback_candidate() {
  local rollback_ok=true
  set +e

  if [[ -L "$CANDIDATE_UPLOADS" ]]; then
    [[ "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] && rm -- "$CANDIDATE_UPLOADS" || rollback_ok=false
  elif [[ -e "$CANDIDATE_UPLOADS" && ! -d "$CANDIDATE_UPLOADS" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    git -C "$CANDIDATE_ROOT" reset --hard "$old_head" >/dev/null 2>&1 || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -d "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" || rollback_ok=false
    if [[ "$rollback_ok" == "true" ]]; then
      find "$CANDIDATE_UPLOADS" -type f -delete
      find "$CANDIDATE_UPLOADS" -depth -type d -empty -delete
      [[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] || rollback_ok=false
    fi
  fi

  if [[ "$rollback_ok" == "true" && ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    ln -s "$LIVE_UPLOADS" "$CANDIDATE_UPLOADS" || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -f "$previous_vite_backup" && ! -L "$previous_vite_backup" ]]; then
    cp -- "$previous_vite_backup" "$VITE_CONFIG" || rollback_ok=false
    [[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG" 2>/dev/null || true)" == "$previous_vite_sha" ]] || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$previous_vite_sha" \
      bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null 2>&1 || rollback_ok=false
  fi
  if [[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)" != "$old_head" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    echo "CANDIDATE_BACKEND_ROLLBACK=PASS; original inactive Candidate source and persistent upload mapping restored." >&2
  else
    echo "CANDIDATE_BACKEND_ROLLBACK=BLOCKED; administrator review is required. Private rollback bundle: $backup_dir" >&2
  fi
  set -e
  [[ "$rollback_ok" == "true" ]]
}

cleanup() {
  local status=$?
  trap - EXIT
  if [[ "$status" -ne 0 && "$refresh_started" -eq 1 && "$refresh_complete" != "true" ]]; then
    if ! rollback_candidate; then
      echo "CANDIDATE_BACKEND_REFRESH=CRITICAL; Candidate rollback needs administrator review." >&2
    fi
  fi
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
  if [[ "$refresh_complete" == "true" ]]; then
    echo "CANDIDATE_BACKEND_REFRESH=PASS; inactive Candidate Git source updated to the exact triggering commit."
    echo "CANDIDATE_FRONTEND_BUILD_UNCHANGED=PASS; dist and its payment-ready build metadata were not rewritten."
    echo "CANDIDATE_UPLOADS_MAPPING=PASS; Live Staging upload target and preserved source snapshot retained."
    echo "NO_API_RESTART=PASS; NO_NGINX_RELOAD=PASS; NO_DATABASE_WRITE=PASS; PRODUCTION_UNTOUCHED=PASS."
    echo "CANDIDATE_SOURCE_ROLLBACK_BACKUP=$backup_dir"
  fi
  exit "$status"
}
trap cleanup EXIT

refresh_started=1
# Temporarily remove only the known Candidate uploads symlink. The active API
# remains on LIVE_BACKEND; the link target itself is never opened for writing.
rm -- "$CANDIDATE_UPLOADS"
[[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] ||
  fail "the verified Candidate uploads symlink could not be removed."

git -C "$CANDIDATE_ROOT" reset --hard "$target_head" ||
  fail "the inactive Candidate checkout could not be advanced to the exact triggering commit."

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] ||
  fail "Candidate HEAD did not advance to the exact target commit."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the Candidate Vite config does not match the exact target commit."

git_upload_count="$(git -C "$CANDIDATE_ROOT" ls-tree -r --name-only "$target_head" -- back-end/public/uploads | wc -l | tr -d '[:space:]')"
[[ "$git_upload_count" == "30" ]] || fail "the target Git tree no longer contains the approved 30 tracked upload files."
verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" ||
  fail "the target checkout's restored uploads differ from the independently preserved source snapshot."
remove_restored_upload_snapshot "$CANDIDATE_UPLOADS"

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] || fail "Candidate HEAD changed during post-refresh validation."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the final Candidate Vite configuration differs from the target Git blob."
[[ -L "$CANDIDATE_UPLOADS" && "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate uploads link is not mapped to Live Staging storage."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate upload path does not resolve to Live Staging storage."
STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the refreshed Candidate mapped-worktree did not pass the strict preservation checker."

if [[ -n "$frontend_index_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
    fail "the existing Candidate frontend build disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')" == "$frontend_index_before" ]] ||
    fail "the existing Candidate frontend build changed unexpectedly."
fi
if [[ -n "$staging_env_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]] ||
    fail "the generated Staging frontend environment file disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')" == "$staging_env_before" ]] ||
    fail "the generated Staging frontend environment file changed unexpectedly."
fi
if [[ -n "$backend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules" 2>/dev/null || true)" == "$backend_modules_before" ]] ||
    fail "the existing Candidate backend node_modules directory was replaced."
fi
if [[ -n "$frontend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules" 2>/dev/null || true)" == "$frontend_modules_before" ]] ||
    fail "the existing Candidate frontend node_modules directory was replaced."
fi

[[ "$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)" == "$active_state" ]] ||
  fail "the Staging API service state changed during the Candidate source refresh."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API process moved away from Live Staging during Candidate refresh."
[[ "$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)" == "$main_pid" ]] ||
  fail "the active Staging API process identity changed during Candidate refresh."
nginx_report_after="$tmp_remote/candidate-refresh-nginx-inspection-after.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report_after" 2>&1; then
  fail "the Staging Nginx vhost could not be re-inspected after Candidate refresh."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report_after" ||
  fail "the Staging Nginx frontend root changed during Candidate refresh."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report_after"; then
  fail "Nginx unexpectedly began serving Candidate frontend content during source refresh."
fi
[[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
  fail "the existing Candidate frontend build entrypoint is not a regular file."

refresh_complete=true
\\t'*}"
    git_path="${entry#*nginx_inspector="$tmp_remote/inspect-staging-nginx-sitemap.sh"
bundle="$tmp_remote/candidate-source-update.bundle"
[[ -f "$checker" && ! -L "$checker" ]] || fail "the trusted mapped-worktree checker is missing."
[[ -f "$nginx_inspector" && ! -L "$nginx_inspector" ]] || fail "the read-only Nginx inspector is missing."
[[ -f "$bundle" && ! -L "$bundle" && -s "$bundle" ]] || fail "the exact Candidate source bundle is missing."
chmod 600 "$bundle"

STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the current Candidate mapped-worktree baseline did not pass."

# The current service and Nginx must continue serving the separate Live Staging checkout.
active_state="$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
main_pid="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
service_user="$(systemctl show "$SERVICE" --property=User --value 2>/dev/null || true)"
service_cwd="$(systemctl show "$SERVICE" --property=WorkingDirectory --value 2>/dev/null || true)"
[[ "$active_state" == "active" && "$main_pid" =~ ^[1-9][0-9]*$ ]] ||
  fail "the existing Staging API process cannot be identified as active."
[[ "$service_user" == "deploy" && "$service_cwd" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API unit is not bound to the old Live Staging backend."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active API process is not running from the old Live Staging backend."

nginx_report="$tmp_remote/candidate-refresh-nginx-inspection.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report" 2>&1; then
  fail "the Staging Nginx vhost could not be inspected read-only."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report" ||
  fail "Nginx no longer points to the exact existing Live Staging document root."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report"; then
  fail "the Candidate frontend is already referenced by Nginx; refusing to refresh an active path."
fi

bundle_ref="refs/persoona-staging-refresh/$target_head"
cleanup_bundle_ref() {
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
}
trap cleanup_bundle_ref EXIT
if git -C "$CANDIDATE_ROOT" show-ref --verify --quiet "$bundle_ref"; then
  fail "the Candidate refresh target ref already exists; manual review is required."
fi
git -C "$CANDIDATE_ROOT" bundle verify "$bundle" >/dev/null 2>&1 ||
  fail "the trusted source bundle is invalid or its prerequisite commit is missing."
git -C "$CANDIDATE_ROOT" fetch --quiet "$bundle" "refs/heads/persoona-staging-refresh:refs/persoona-staging-refresh/$target_head" ||
  fail "the exact Candidate source bundle could not be imported."
[[ "$(git -C "$CANDIDATE_ROOT" rev-parse "$bundle_ref^{commit}")" == "$target_head" ]] ||
  fail "the imported Candidate source ref does not resolve to the exact requested commit."
git -C "$CANDIDATE_ROOT" merge-base --is-ancestor "$baseline_head" "$target_head" ||
  fail "the target commit is not a descendant of the independently inspected Candidate baseline."

# Reject dependency or upload-source changes after the exact bundle objects are imported.
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- \
  back-end/package.json back-end/package-lock.json front-end/package.json front-end/package-lock.json; then
  fail "the target commit changes dependency manifests; a separately reviewed dependency refresh is required."
fi
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- back-end/public/uploads; then
  fail "the target commit changes Candidate upload source files; refusing to overwrite the preserved upload mapping."
fi

# Pin the existing local data and generated frontend footprint before changing the inactive checkout.
previous_vite_backup="$tmp_remote/previous-candidate-vite.config.js"
cp -- "$VITE_CONFIG" "$previous_vite_backup"
chmod 600 "$previous_vite_backup"
previous_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$previous_vite_backup")"
[[ "$previous_vite_sha" == "$expected_vite_sha" ]] || fail "the Vite rollback copy failed its blob verification."

frontend_index_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]]; then
  frontend_index_before="$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')"
fi
staging_env_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]]; then
  staging_env_before="$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')"
fi
backend_modules_before=""
if [[ -d "$CANDIDATE_BACKEND/node_modules" && ! -L "$CANDIDATE_BACKEND/node_modules" ]]; then
  backend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules")"
fi
frontend_modules_before=""
if [[ -d "$CANDIDATE_ROOT/front-end/node_modules" && ! -L "$CANDIDATE_ROOT/front-end/node_modules" ]]; then
  frontend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules")"
fi

backup_root="$HOME/persoona-staging-candidate-source-backups"
[[ ! -L "$backup_root" ]] || fail "the private Candidate source backup root is symbolic."
mkdir -p "$backup_root"
chmod 700 "$backup_root"
[[ "$(stat -c '%U:%a' "$backup_root")" == "deploy:700" ]] ||
  fail "the private Candidate source backup root has unsafe ownership or permissions."
backup_name="$(date -u +%Y%m%dT%H%M%SZ)-$$"
backup_dir="$backup_root/$backup_name"
mkdir -- "$backup_dir"
chmod 700 "$backup_dir"
cp -- "$bundle" "$backup_dir/candidate-source-update.bundle"
cp -- "$previous_vite_backup" "$backup_dir/previous-vite.config.js"
chmod 600 "$backup_dir/candidate-source-update.bundle" "$backup_dir/previous-vite.config.js"
cat > "$backup_dir/manifest.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","baselineHead":"$baseline_head","targetHead":"$target_head","previousViteBlobSha":"$previous_vite_sha","targetViteBlobSha":"$expected_vite_sha","candidateUploadsSymlink":"$LIVE_UPLOADS","preservedUploadSnapshot":"$PRESERVED_UPLOADS","liveApiWorkingDirectory":"$LIVE_BACKEND","nginxConfigChanged":false,"apiRestarted":false,"databaseChanged":false,"createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
chmod 600 "$backup_dir/manifest.json"

refresh_started=0
refresh_complete=false

verify_restored_upload_snapshot() {
  local source="$1"
  [[ -d "$source" && ! -L "$source" ]] || return 1
  if find "$source" -type l -print -quit | grep -q .; then return 1; fi
  if find "$source" ! -type f ! -type d -print -quit | grep -q .; then return 1; fi
  [[ "$(find "$source" -type f | wc -l | tr -d '[:space:]')" == "30" ]] || return 1
  diff -qr -- "$source" "$PRESERVED_UPLOADS" >/dev/null
}

remove_restored_upload_snapshot() {
  local source="$1"
  verify_restored_upload_snapshot "$source" ||
    fail "the restored tracked upload directory does not exactly match the preserved 30-file snapshot."
  find "$source" -type f -delete
  find "$source" -depth -type d -empty -delete
  [[ ! -e "$source" && ! -L "$source" ]] || fail "the verified temporary Candidate upload directory could not be removed."
  ln -s "$LIVE_UPLOADS" "$source"
  [[ -L "$source" && "$(readlink -- "$source")" == "$LIVE_UPLOADS" ]] ||
    fail "the Candidate persistent upload symlink could not be restored."
}

rollback_candidate() {
  local rollback_ok=true
  set +e

  if [[ -L "$CANDIDATE_UPLOADS" ]]; then
    [[ "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] && rm -- "$CANDIDATE_UPLOADS" || rollback_ok=false
  elif [[ -e "$CANDIDATE_UPLOADS" && ! -d "$CANDIDATE_UPLOADS" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    git -C "$CANDIDATE_ROOT" reset --hard "$old_head" >/dev/null 2>&1 || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -d "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" || rollback_ok=false
    if [[ "$rollback_ok" == "true" ]]; then
      find "$CANDIDATE_UPLOADS" -type f -delete
      find "$CANDIDATE_UPLOADS" -depth -type d -empty -delete
      [[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] || rollback_ok=false
    fi
  fi

  if [[ "$rollback_ok" == "true" && ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    ln -s "$LIVE_UPLOADS" "$CANDIDATE_UPLOADS" || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -f "$previous_vite_backup" && ! -L "$previous_vite_backup" ]]; then
    cp -- "$previous_vite_backup" "$VITE_CONFIG" || rollback_ok=false
    [[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG" 2>/dev/null || true)" == "$previous_vite_sha" ]] || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$previous_vite_sha" \
      bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null 2>&1 || rollback_ok=false
  fi
  if [[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)" != "$old_head" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    echo "CANDIDATE_BACKEND_ROLLBACK=PASS; original inactive Candidate source and persistent upload mapping restored." >&2
  else
    echo "CANDIDATE_BACKEND_ROLLBACK=BLOCKED; administrator review is required. Private rollback bundle: $backup_dir" >&2
  fi
  set -e
  [[ "$rollback_ok" == "true" ]]
}

cleanup() {
  local status=$?
  trap - EXIT
  if [[ "$status" -ne 0 && "$refresh_started" -eq 1 && "$refresh_complete" != "true" ]]; then
    if ! rollback_candidate; then
      echo "CANDIDATE_BACKEND_REFRESH=CRITICAL; Candidate rollback needs administrator review." >&2
    fi
  fi
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
  if [[ "$refresh_complete" == "true" ]]; then
    echo "CANDIDATE_BACKEND_REFRESH=PASS; inactive Candidate Git source updated to the exact triggering commit."
    echo "CANDIDATE_FRONTEND_BUILD_UNCHANGED=PASS; dist and its payment-ready build metadata were not rewritten."
    echo "CANDIDATE_UPLOADS_MAPPING=PASS; Live Staging upload target and preserved source snapshot retained."
    echo "NO_API_RESTART=PASS; NO_NGINX_RELOAD=PASS; NO_DATABASE_WRITE=PASS; PRODUCTION_UNTOUCHED=PASS."
    echo "CANDIDATE_SOURCE_ROLLBACK_BACKUP=$backup_dir"
  fi
  exit "$status"
}
trap cleanup EXIT

refresh_started=1
# Temporarily remove only the known Candidate uploads symlink. The active API
# remains on LIVE_BACKEND; the link target itself is never opened for writing.
rm -- "$CANDIDATE_UPLOADS"
[[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] ||
  fail "the verified Candidate uploads symlink could not be removed."

git -C "$CANDIDATE_ROOT" reset --hard "$target_head" ||
  fail "the inactive Candidate checkout could not be advanced to the exact triggering commit."

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] ||
  fail "Candidate HEAD did not advance to the exact target commit."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the Candidate Vite config does not match the exact target commit."

git_upload_count="$(git -C "$CANDIDATE_ROOT" ls-tree -r --name-only "$target_head" -- back-end/public/uploads | wc -l | tr -d '[:space:]')"
[[ "$git_upload_count" == "30" ]] || fail "the target Git tree no longer contains the approved 30 tracked upload files."
verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" ||
  fail "the target checkout's restored uploads differ from the independently preserved source snapshot."
remove_restored_upload_snapshot "$CANDIDATE_UPLOADS"

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] || fail "Candidate HEAD changed during post-refresh validation."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the final Candidate Vite configuration differs from the target Git blob."
[[ -L "$CANDIDATE_UPLOADS" && "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate uploads link is not mapped to Live Staging storage."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate upload path does not resolve to Live Staging storage."
STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the refreshed Candidate mapped-worktree did not pass the strict preservation checker."

if [[ -n "$frontend_index_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
    fail "the existing Candidate frontend build disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')" == "$frontend_index_before" ]] ||
    fail "the existing Candidate frontend build changed unexpectedly."
fi
if [[ -n "$staging_env_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]] ||
    fail "the generated Staging frontend environment file disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')" == "$staging_env_before" ]] ||
    fail "the generated Staging frontend environment file changed unexpectedly."
fi
if [[ -n "$backend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules" 2>/dev/null || true)" == "$backend_modules_before" ]] ||
    fail "the existing Candidate backend node_modules directory was replaced."
fi
if [[ -n "$frontend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules" 2>/dev/null || true)" == "$frontend_modules_before" ]] ||
    fail "the existing Candidate frontend node_modules directory was replaced."
fi

[[ "$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)" == "$active_state" ]] ||
  fail "the Staging API service state changed during the Candidate source refresh."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API process moved away from Live Staging during Candidate refresh."
[[ "$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)" == "$main_pid" ]] ||
  fail "the active Staging API process identity changed during Candidate refresh."
nginx_report_after="$tmp_remote/candidate-refresh-nginx-inspection-after.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report_after" 2>&1; then
  fail "the Staging Nginx vhost could not be re-inspected after Candidate refresh."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report_after" ||
  fail "the Staging Nginx frontend root changed during Candidate refresh."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report_after"; then
  fail "Nginx unexpectedly began serving Candidate frontend content during source refresh."
fi
[[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
  fail "the existing Candidate frontend build entrypoint is not a regular file."

refresh_complete=true
\\t'}"
    read -r mode type object <<< "$metadata"
    [[ "$mode" == "100644" || "$mode" == "100755" ]] || return 1
    [[ "$type" == "blob" && "$object" =~ ^[0-9a-f]{40}$ ]] || return 1
    relative="${git_path#back-end/public/uploads/}"
    [[ "$git_path" != "$relative" && -n "$relative" ]] || return 1
    file="$directory/$relative"
    [[ -f "$file" && ! -L "$file" ]] || return 1
    expected="$(git -C "$CANDIDATE_ROOT" cat-file blob "$object" | sha256sum | awk '{print $1}')"
    actual="$(sha256sum -- "$file" | awk '{print $1}')"
    [[ "$expected" =~ ^[a-f0-9]{64}$ && "$actual" == "$expected" ]] || return 1
    count=$((count + 1))
  done < <(git -C "$CANDIDATE_ROOT" ls-tree -rz "$revision" -- back-end/public/uploads)
  [[ "$count" -eq 30 ]] || return 1
}

verify_upload_directory_against_git_tree "$PRESERVED_UPLOADS" "$baseline_head" ||
  fail "the preserved 30-file Candidate upload snapshot does not match the baseline Git object hashes."

checker="$tmp_remote/check-staging-candidate-mapped-worktree.sh"
nginx_inspector="$tmp_remote/inspect-staging-nginx-sitemap.sh"
bundle="$tmp_remote/candidate-source-update.bundle"
[[ -f "$checker" && ! -L "$checker" ]] || fail "the trusted mapped-worktree checker is missing."
[[ -f "$nginx_inspector" && ! -L "$nginx_inspector" ]] || fail "the read-only Nginx inspector is missing."
[[ -f "$bundle" && ! -L "$bundle" && -s "$bundle" ]] || fail "the exact Candidate source bundle is missing."
chmod 600 "$bundle"

STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the current Candidate mapped-worktree baseline did not pass."

# The current service and Nginx must continue serving the separate Live Staging checkout.
active_state="$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)"
main_pid="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
service_user="$(systemctl show "$SERVICE" --property=User --value 2>/dev/null || true)"
service_cwd="$(systemctl show "$SERVICE" --property=WorkingDirectory --value 2>/dev/null || true)"
[[ "$active_state" == "active" && "$main_pid" =~ ^[1-9][0-9]*$ ]] ||
  fail "the existing Staging API process cannot be identified as active."
[[ "$service_user" == "deploy" && "$service_cwd" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API unit is not bound to the old Live Staging backend."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active API process is not running from the old Live Staging backend."

nginx_report="$tmp_remote/candidate-refresh-nginx-inspection.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report" 2>&1; then
  fail "the Staging Nginx vhost could not be inspected read-only."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report" ||
  fail "Nginx no longer points to the exact existing Live Staging document root."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report"; then
  fail "the Candidate frontend is already referenced by Nginx; refusing to refresh an active path."
fi

bundle_ref="refs/persoona-staging-refresh/$target_head"
cleanup_bundle_ref() {
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
}
trap cleanup_bundle_ref EXIT
if git -C "$CANDIDATE_ROOT" show-ref --verify --quiet "$bundle_ref"; then
  fail "the Candidate refresh target ref already exists; manual review is required."
fi
git -C "$CANDIDATE_ROOT" bundle verify "$bundle" >/dev/null 2>&1 ||
  fail "the trusted source bundle is invalid or its prerequisite commit is missing."
git -C "$CANDIDATE_ROOT" fetch --quiet "$bundle" "refs/heads/persoona-staging-refresh:refs/persoona-staging-refresh/$target_head" ||
  fail "the exact Candidate source bundle could not be imported."
[[ "$(git -C "$CANDIDATE_ROOT" rev-parse "$bundle_ref^{commit}")" == "$target_head" ]] ||
  fail "the imported Candidate source ref does not resolve to the exact requested commit."
git -C "$CANDIDATE_ROOT" merge-base --is-ancestor "$baseline_head" "$target_head" ||
  fail "the target commit is not a descendant of the independently inspected Candidate baseline."

# Reject dependency or upload-source changes after the exact bundle objects are imported.
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- \
  back-end/package.json back-end/package-lock.json front-end/package.json front-end/package-lock.json; then
  fail "the target commit changes dependency manifests; a separately reviewed dependency refresh is required."
fi
if ! git -C "$CANDIDATE_ROOT" diff --quiet "$baseline_head" "$target_head" -- back-end/public/uploads; then
  fail "the target commit changes Candidate upload source files; refusing to overwrite the preserved upload mapping."
fi

# Pin the existing local data and generated frontend footprint before changing the inactive checkout.
previous_vite_backup="$tmp_remote/previous-candidate-vite.config.js"
cp -- "$VITE_CONFIG" "$previous_vite_backup"
chmod 600 "$previous_vite_backup"
previous_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$previous_vite_backup")"
[[ "$previous_vite_sha" == "$expected_vite_sha" ]] || fail "the Vite rollback copy failed its blob verification."

frontend_index_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]]; then
  frontend_index_before="$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')"
fi
staging_env_before=""
if [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]]; then
  staging_env_before="$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')"
fi
backend_modules_before=""
if [[ -d "$CANDIDATE_BACKEND/node_modules" && ! -L "$CANDIDATE_BACKEND/node_modules" ]]; then
  backend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules")"
fi
frontend_modules_before=""
if [[ -d "$CANDIDATE_ROOT/front-end/node_modules" && ! -L "$CANDIDATE_ROOT/front-end/node_modules" ]]; then
  frontend_modules_before="$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules")"
fi

backup_root="$HOME/persoona-staging-candidate-source-backups"
[[ ! -L "$backup_root" ]] || fail "the private Candidate source backup root is symbolic."
mkdir -p "$backup_root"
chmod 700 "$backup_root"
[[ "$(stat -c '%U:%a' "$backup_root")" == "deploy:700" ]] ||
  fail "the private Candidate source backup root has unsafe ownership or permissions."
backup_name="$(date -u +%Y%m%dT%H%M%SZ)-$$"
backup_dir="$backup_root/$backup_name"
mkdir -- "$backup_dir"
chmod 700 "$backup_dir"
cp -- "$bundle" "$backup_dir/candidate-source-update.bundle"
cp -- "$previous_vite_backup" "$backup_dir/previous-vite.config.js"
chmod 600 "$backup_dir/candidate-source-update.bundle" "$backup_dir/previous-vite.config.js"
cat > "$backup_dir/manifest.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","baselineHead":"$baseline_head","targetHead":"$target_head","previousViteBlobSha":"$previous_vite_sha","targetViteBlobSha":"$expected_vite_sha","candidateUploadsSymlink":"$LIVE_UPLOADS","preservedUploadSnapshot":"$PRESERVED_UPLOADS","liveApiWorkingDirectory":"$LIVE_BACKEND","nginxConfigChanged":false,"apiRestarted":false,"databaseChanged":false,"createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
chmod 600 "$backup_dir/manifest.json"

refresh_started=0
refresh_complete=false

verify_restored_upload_snapshot() {
  local source="$1"
  [[ -d "$source" && ! -L "$source" ]] || return 1
  if find "$source" -type l -print -quit | grep -q .; then return 1; fi
  if find "$source" ! -type f ! -type d -print -quit | grep -q .; then return 1; fi
  [[ "$(find "$source" -type f | wc -l | tr -d '[:space:]')" == "30" ]] || return 1
  diff -qr -- "$source" "$PRESERVED_UPLOADS" >/dev/null
}

remove_restored_upload_snapshot() {
  local source="$1"
  verify_restored_upload_snapshot "$source" ||
    fail "the restored tracked upload directory does not exactly match the preserved 30-file snapshot."
  find "$source" -type f -delete
  find "$source" -depth -type d -empty -delete
  [[ ! -e "$source" && ! -L "$source" ]] || fail "the verified temporary Candidate upload directory could not be removed."
  ln -s "$LIVE_UPLOADS" "$source"
  [[ -L "$source" && "$(readlink -- "$source")" == "$LIVE_UPLOADS" ]] ||
    fail "the Candidate persistent upload symlink could not be restored."
}

rollback_candidate() {
  local rollback_ok=true
  set +e

  if [[ -L "$CANDIDATE_UPLOADS" ]]; then
    [[ "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] && rm -- "$CANDIDATE_UPLOADS" || rollback_ok=false
  elif [[ -e "$CANDIDATE_UPLOADS" && ! -d "$CANDIDATE_UPLOADS" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    git -C "$CANDIDATE_ROOT" reset --hard "$old_head" >/dev/null 2>&1 || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -d "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" || rollback_ok=false
    if [[ "$rollback_ok" == "true" ]]; then
      find "$CANDIDATE_UPLOADS" -type f -delete
      find "$CANDIDATE_UPLOADS" -depth -type d -empty -delete
      [[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] || rollback_ok=false
    fi
  fi

  if [[ "$rollback_ok" == "true" && ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]]; then
    ln -s "$LIVE_UPLOADS" "$CANDIDATE_UPLOADS" || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" && -f "$previous_vite_backup" && ! -L "$previous_vite_backup" ]]; then
    cp -- "$previous_vite_backup" "$VITE_CONFIG" || rollback_ok=false
    [[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG" 2>/dev/null || true)" == "$previous_vite_sha" ]] || rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$previous_vite_sha" \
      bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null 2>&1 || rollback_ok=false
  fi
  if [[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)" != "$old_head" ]]; then
    rollback_ok=false
  fi

  if [[ "$rollback_ok" == "true" ]]; then
    echo "CANDIDATE_BACKEND_ROLLBACK=PASS; original inactive Candidate source and persistent upload mapping restored." >&2
  else
    echo "CANDIDATE_BACKEND_ROLLBACK=BLOCKED; administrator review is required. Private rollback bundle: $backup_dir" >&2
  fi
  set -e
  [[ "$rollback_ok" == "true" ]]
}

cleanup() {
  local status=$?
  trap - EXIT
  if [[ "$status" -ne 0 && "$refresh_started" -eq 1 && "$refresh_complete" != "true" ]]; then
    if ! rollback_candidate; then
      echo "CANDIDATE_BACKEND_REFRESH=CRITICAL; Candidate rollback needs administrator review." >&2
    fi
  fi
  git -C "$CANDIDATE_ROOT" update-ref -d "$bundle_ref" >/dev/null 2>&1 || true
  if [[ "$refresh_complete" == "true" ]]; then
    echo "CANDIDATE_BACKEND_REFRESH=PASS; inactive Candidate Git source updated to the exact triggering commit."
    echo "CANDIDATE_FRONTEND_BUILD_UNCHANGED=PASS; dist and its payment-ready build metadata were not rewritten."
    echo "CANDIDATE_UPLOADS_MAPPING=PASS; Live Staging upload target and preserved source snapshot retained."
    echo "NO_API_RESTART=PASS; NO_NGINX_RELOAD=PASS; NO_DATABASE_WRITE=PASS; PRODUCTION_UNTOUCHED=PASS."
    echo "CANDIDATE_SOURCE_ROLLBACK_BACKUP=$backup_dir"
  fi
  exit "$status"
}
trap cleanup EXIT

refresh_started=1
# Temporarily remove only the known Candidate uploads symlink. The active API
# remains on LIVE_BACKEND; the link target itself is never opened for writing.
rm -- "$CANDIDATE_UPLOADS"
[[ ! -e "$CANDIDATE_UPLOADS" && ! -L "$CANDIDATE_UPLOADS" ]] ||
  fail "the verified Candidate uploads symlink could not be removed."

git -C "$CANDIDATE_ROOT" reset --hard "$target_head" ||
  fail "the inactive Candidate checkout could not be advanced to the exact triggering commit."

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] ||
  fail "Candidate HEAD did not advance to the exact target commit."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the Candidate Vite config does not match the exact target commit."

git_upload_count="$(git -C "$CANDIDATE_ROOT" ls-tree -r --name-only "$target_head" -- back-end/public/uploads | wc -l | tr -d '[:space:]')"
[[ "$git_upload_count" == "30" ]] || fail "the target Git tree no longer contains the approved 30 tracked upload files."
verify_upload_directory_against_git_tree "$CANDIDATE_UPLOADS" "$target_head" ||
  fail "the restored Candidate uploads do not match the exact target Git tree."
verify_restored_upload_snapshot "$CANDIDATE_UPLOADS" ||
  fail "the target checkout's restored uploads differ from the independently preserved source snapshot."
remove_restored_upload_snapshot "$CANDIDATE_UPLOADS"

[[ "$(git -C "$CANDIDATE_ROOT" rev-parse HEAD)" == "$target_head" ]] || fail "Candidate HEAD changed during post-refresh validation."
[[ "$(git -C "$CANDIDATE_ROOT" hash-object -- "$VITE_CONFIG")" == "$expected_vite_sha" ]] ||
  fail "the final Candidate Vite configuration differs from the target Git blob."
[[ -L "$CANDIDATE_UPLOADS" && "$(readlink -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate uploads link is not mapped to Live Staging storage."
[[ "$(readlink -f -- "$CANDIDATE_UPLOADS")" == "$LIVE_UPLOADS" ]] ||
  fail "the final Candidate upload path does not resolve to Live Staging storage."
STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "the refreshed Candidate mapped-worktree did not pass the strict preservation checker."

if [[ -n "$frontend_index_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
    fail "the existing Candidate frontend build disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/dist/index.html" | awk '{print $1}')" == "$frontend_index_before" ]] ||
    fail "the existing Candidate frontend build changed unexpectedly."
fi
if [[ -n "$staging_env_before" ]]; then
  [[ -f "$CANDIDATE_ROOT/front-end/.env.staging" && ! -L "$CANDIDATE_ROOT/front-end/.env.staging" ]] ||
    fail "the generated Staging frontend environment file disappeared."
  [[ "$(sha256sum "$CANDIDATE_ROOT/front-end/.env.staging" | awk '{print $1}')" == "$staging_env_before" ]] ||
    fail "the generated Staging frontend environment file changed unexpectedly."
fi
if [[ -n "$backend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_BACKEND/node_modules" 2>/dev/null || true)" == "$backend_modules_before" ]] ||
    fail "the existing Candidate backend node_modules directory was replaced."
fi
if [[ -n "$frontend_modules_before" ]]; then
  [[ "$(stat -c '%d:%i' "$CANDIDATE_ROOT/front-end/node_modules" 2>/dev/null || true)" == "$frontend_modules_before" ]] ||
    fail "the existing Candidate frontend node_modules directory was replaced."
fi

[[ "$(systemctl show "$SERVICE" --property=ActiveState --value 2>/dev/null || true)" == "$active_state" ]] ||
  fail "the Staging API service state changed during the Candidate source refresh."
[[ "$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)" == "$LIVE_BACKEND" ]] ||
  fail "the active Staging API process moved away from Live Staging during Candidate refresh."
[[ "$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)" == "$main_pid" ]] ||
  fail "the active Staging API process identity changed during Candidate refresh."
nginx_report_after="$tmp_remote/candidate-refresh-nginx-inspection-after.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$nginx_inspector" >"$nginx_report_after" 2>&1; then
  fail "the Staging Nginx vhost could not be re-inspected after Candidate refresh."
fi
grep -Fq "root $LIVE_ROOT/front-end/dist;" "$nginx_report_after" ||
  fail "the Staging Nginx frontend root changed during Candidate refresh."
if grep -Fq "root $CANDIDATE_ROOT/front-end/dist;" "$nginx_report_after"; then
  fail "Nginx unexpectedly began serving Candidate frontend content during source refresh."
fi
[[ -f "$CANDIDATE_ROOT/front-end/dist/index.html" && ! -L "$CANDIDATE_ROOT/front-end/dist/index.html" ]] ||
  fail "the existing Candidate frontend build entrypoint is not a regular file."

refresh_complete=true
