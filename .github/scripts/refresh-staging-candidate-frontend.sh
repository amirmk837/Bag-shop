#!/usr/bin/env bash
set -Eeuo pipefail

readonly CANDIDATE_ROOT="/var/www/persoona-staging-candidate"
readonly LIVE_ROOT="/var/www/persoona-staging"
readonly SERVICE="persoona-staging-api.service"
readonly EXPECTED_CANDIDATE_HEAD="ea556c3e7b6c6b767bca16d7d9e610db163812ad"
readonly EXPECTED_OLD_VITE_BLOB="0e66ecdbaa209d28108191540bd44d63cb6de051"
readonly EXPECTED_LIVE_API_CWD="/var/www/persoona-staging/back-end"
readonly EXPECTED_LIVE_FRONTEND_ROOT="/var/www/persoona-staging/front-end/dist"
readonly EXPECTED_CANDIDATE_FRONTEND_ROOT="/var/www/persoona-staging-candidate/front-end/dist"

fail() {
  printf 'CANDIDATE_FRONTEND_REFRESH=FAIL; %s\n' "$1" >&2
  exit 1
}

[[ "$(id -un)" == "deploy" ]] || fail "the refresh must run as the Staging deploy account."
[[ "$#" -eq 3 ]] || fail "expected exactly the temporary directory, Vite blob SHA and source commit."
tmp_remote="$1"
expected_vite_sha="$2"
source_commit="$3"

[[ "$tmp_remote" =~ ^/tmp/persoona-staging-diagnostics\.[A-Za-z0-9]+$ ]] ||
  fail "the remote temporary directory is outside the permitted prefix."
[[ -d "$tmp_remote" && ! -L "$tmp_remote" ]] || fail "the remote temporary directory is missing or unsafe."
[[ "$expected_vite_sha" =~ ^[0-9a-f]{40}$ ]] || fail "the expected Vite blob SHA is invalid."
[[ "$source_commit" =~ ^[0-9a-f]{40}$ ]] || fail "the source commit SHA is invalid."

candidate_real="$(readlink -f -- "$CANDIDATE_ROOT")"
live_real="$(readlink -f -- "$LIVE_ROOT")"
[[ "$candidate_real" == "$CANDIDATE_ROOT" && -d "$candidate_real" && ! -L "$CANDIDATE_ROOT" ]] ||
  fail "the Candidate root is missing, redirected or symbolic."
[[ "$live_real" == "$LIVE_ROOT" && -d "$live_real" && ! -L "$LIVE_ROOT" ]] ||
  fail "the Live Staging root is missing, redirected or symbolic."

candidate_frontend="$CANDIDATE_ROOT/front-end"
vite_config="$candidate_frontend/vite.config.js"
candidate_uploads="$CANDIDATE_ROOT/back-end/public/uploads"
live_uploads="$LIVE_ROOT/back-end/public/uploads"
[[ -d "$candidate_frontend" && ! -L "$candidate_frontend" ]] || fail "Candidate frontend directory is unsafe."
[[ -f "$vite_config" && ! -L "$vite_config" ]] || fail "Candidate Vite configuration is missing or symbolic."
[[ -d "$candidate_frontend/dist" && ! -L "$candidate_frontend/dist" ]] || fail "Candidate dist is missing or symbolic."

candidate_head="$(git -C "$CANDIDATE_ROOT" rev-parse HEAD 2>/dev/null || true)"
[[ "$candidate_head" == "$EXPECTED_CANDIDATE_HEAD" ]] ||
  fail "Candidate checkout head changed from the independently inspected baseline; manual review is required."

source_config="$tmp_remote/vite.config.js"
[[ -f "$source_config" && ! -L "$source_config" ]] || fail "the trusted Vite configuration file was not transferred."
source_config_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$source_config")"
[[ "$source_config_sha" == "$expected_vite_sha" ]] ||
  fail "the transferred Vite configuration does not match the exact triggering GitHub blob."
grep -Fq 'VITE_PAYMENT_FLOW_READY !== "true"' "$source_config" ||
  fail "the Vite configuration does not enforce the Staging payment UI flag."

current_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$vite_config")"
[[ "$current_vite_sha" == "$EXPECTED_OLD_VITE_BLOB" || "$current_vite_sha" == "$expected_vite_sha" ]] ||
  fail "Candidate Vite configuration differs from both the inspected baseline and approved target."

[[ -L "$candidate_uploads" ]] || fail "Candidate uploads is not the expected symlink."
[[ "$(readlink -- "$candidate_uploads")" == "$live_uploads" ]] || fail "Candidate uploads symlink target changed."
[[ "$(readlink -f -- "$candidate_uploads")" == "$live_uploads" ]] || fail "Candidate uploads no longer resolve to Live Staging storage."

# Never refresh a Candidate that is already serving API traffic.
main_pid="$(systemctl show "$SERVICE" --property=MainPID --value 2>/dev/null || true)"
[[ "$main_pid" =~ ^[1-9][0-9]*$ && -d "/proc/$main_pid" ]] ||
  fail "the active Staging API process cannot be identified."
process_cwd="$(readlink -f -- "/proc/$main_pid/cwd" 2>/dev/null || true)"
[[ "$process_cwd" == "$EXPECTED_LIVE_API_CWD" ]] ||
  fail "the active API is not using the old Live Staging checkout; Candidate refresh stopped."

# Read-only Nginx inspection proves Candidate dist is not the currently served frontend.
nginx_report="$tmp_remote/frontend-nginx-inspection.txt"
if ! STAGING_NGINX_SERVER_NAME=staging.persoona.ir bash "$tmp_remote/inspect-staging-nginx-sitemap.sh" > "$nginx_report" 2>&1; then
  fail "the Staging frontend Nginx vhost could not be inspected read-only."
fi
grep -Fq "root $EXPECTED_LIVE_FRONTEND_ROOT;" "$nginx_report" ||
  fail "Nginx no longer points to the inspected Live Staging frontend root."
if grep -Fq "root $EXPECTED_CANDIDATE_FRONTEND_ROOT;" "$nginx_report"; then
  fail "Candidate frontend is already referenced by Nginx; refusing to overwrite a potentially active build."
fi

checker="$tmp_remote/check-staging-candidate-mapped-worktree.sh"
[[ -f "$checker" && ! -L "$checker" ]] || fail "the mapped-worktree checker is missing."
STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
  bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT" >/dev/null ||
  fail "Candidate mapped-worktree preconditions did not pass."

[[ -x "$candidate_frontend/node_modules/.bin/vite" ]] ||
  fail "Candidate frontend dependencies are not installed; no dependency installation was attempted."

build_root="$(mktemp -d "$candidate_frontend/.staging-refresh.XXXXXX")"
case "$build_root" in
  "$candidate_frontend"/.staging-refresh.*) ;;
  *) fail "the temporary build directory is outside Candidate frontend." ;;
esac
[[ -d "$build_root" && ! -L "$build_root" ]] || fail "the temporary build directory is unsafe."

refresh_complete=false
cleanup() {
  status=$?
  if [[ "$refresh_complete" != "true" ]]; then
    if [[ -d "$build_root/previous-dist" && ! -L "$build_root/previous-dist" ]]; then
      if [[ -e "$candidate_frontend/dist" ]]; then
        if [[ -L "$candidate_frontend/dist" || ! -d "$candidate_frontend/dist" ]]; then
          echo "CANDIDATE_FRONTEND_ROLLBACK=BLOCKED; Candidate dist path became unsafe." >&2
          status=1
        else
          rm -rf -- "$candidate_frontend/dist"
        fi
      fi
      if [[ ! -e "$candidate_frontend/dist" ]]; then
        mv -- "$build_root/previous-dist" "$candidate_frontend/dist" || status=1
      fi
    fi
    if [[ -f "$build_root/previous-vite.config.js" && ! -L "$build_root/previous-vite.config.js" ]]; then
      if [[ -e "$vite_config" ]]; then
        if [[ -L "$vite_config" || ! -f "$vite_config" ]]; then
          echo "CANDIDATE_FRONTEND_ROLLBACK=BLOCKED; Candidate Vite path became unsafe." >&2
          status=1
        else
          rm -f -- "$vite_config"
        fi
      fi
      if [[ ! -e "$vite_config" ]]; then
        mv -- "$build_root/previous-vite.config.js" "$vite_config" || status=1
      fi
    fi
    echo "CANDIDATE_FRONTEND_REFRESH=ROLLED_BACK" >&2
  fi
  case "$build_root" in
    "$candidate_frontend"/.staging-refresh.*)
      [[ ! -L "$build_root" ]] && rm -rf -- "$build_root"
      ;;
    *) echo "CANDIDATE_FRONTEND_TEMP_CLEANUP=BLOCKED" >&2; status=1 ;;
  esac
  exit "$status"
}
trap cleanup EXIT

cp -- "$source_config" "$build_root/vite.config.staging-refresh.js"
chmod 600 "$build_root/vite.config.staging-refresh.js"
mkdir -p "$build_root/dist"

(
  cd "$candidate_frontend"
  VITE_API_URL="https://staging-api.persoona.ir/api" \
  VITE_SITE_ORIGIN="https://staging.persoona.ir" \
  VITE_PAYMENT_FLOW_READY="true" \
    npm run build:staging -- \
      --config "$build_root/vite.config.staging-refresh.js" \
      --outDir "$build_root/dist" \
      --emptyOutDir
)

[[ -s "$build_root/dist/index.html" ]] || fail "the Staging frontend build did not produce index.html."
asset_count="$(find "$build_root/dist/assets" -type f -print 2>/dev/null | wc -l | tr -d '[:space:]')"
[[ "$asset_count" =~ ^[0-9]+$ && "$asset_count" -gt 0 ]] ||
  fail "the Staging frontend build produced no bundled assets."

cat > "$build_root/dist/persoona-staging-build.json" <<EOF
{"schemaVersion":1,"environment":"STAGING","sourceCommit":"$source_commit","viteConfigBlobSha":"$expected_vite_sha","apiOrigin":"https://staging-api.persoona.ir/api","siteOrigin":"https://staging.persoona.ir","paymentFlowReady":true,"serverLivePaymentsAllowed":false}
EOF
node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(p.environment!=="STAGING"||p.paymentFlowReady!==true||p.serverLivePaymentsAllowed!==false)process.exit(1)' \
  "$build_root/dist/persoona-staging-build.json"

backup_root="$HOME/persoona-staging-candidate-build-backups"
[[ ! -L "$backup_root" ]] || fail "the Candidate build backup root is symbolic."
mkdir -p "$backup_root"
chmod 700 "$backup_root"
[[ "$(stat -c '%U' "$backup_root")" == "deploy" && "$(stat -c '%a' "$backup_root")" == "700" ]] ||
  fail "the Candidate build backup root ownership or permissions are unsafe."

backup_name="$(date -u +%Y%m%dT%H%M%SZ)-$$"
backup_dir="$backup_root/$backup_name"
mkdir -- "$backup_dir"
chmod 700 "$backup_dir"
cp -- "$vite_config" "$backup_dir/vite.config.js"
chmod 600 "$backup_dir/vite.config.js"
tar -C "$candidate_frontend" -cf "$backup_dir/dist.tar" dist
chmod 600 "$backup_dir/dist.tar"
tar -tf "$backup_dir/dist.tar" | grep -Fxq "dist/index.html" ||
  fail "the previous Candidate dist archive did not validate."

cat > "$backup_dir/manifest.json" <<EOF
{"schemaVersion":1,"environment":"STAGING_ONLY","candidateHead":"$candidate_head","sourceCommit":"$source_commit","previousViteConfigBlobSha":"$current_vite_sha","nextViteConfigBlobSha":"$expected_vite_sha","previousDistArchive":"dist.tar","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}
EOF
chmod 600 "$backup_dir/manifest.json"

# Both renames stay on the Candidate frontend filesystem. The EXIT trap
# restores the previous dist and config if either switch or final check fails.
mv -- "$candidate_frontend/dist" "$build_root/previous-dist"
mv -- "$build_root/dist" "$candidate_frontend/dist"
mv -- "$vite_config" "$build_root/previous-vite.config.js"
mv -- "$build_root/vite.config.staging-refresh.js" "$vite_config"
chmod 644 "$vite_config"

final_vite_sha="$(git -C "$CANDIDATE_ROOT" hash-object -- "$vite_config")"
[[ "$final_vite_sha" == "$expected_vite_sha" ]] ||
  fail "the installed Candidate Vite configuration failed its Git blob check."

[[ -s "$candidate_frontend/dist/index.html" && -s "$candidate_frontend/dist/persoona-staging-build.json" ]] ||
  fail "the Candidate dist did not survive the atomic swap."
refresh_temp_relative="${build_root#"$CANDIDATE_ROOT"/}"
if ! STAGING_EXPECT_FRONTEND_VITE_CONFIG_BLOB_SHA="$expected_vite_sha" \
     STAGING_EXPECT_CANDIDATE_REFRESH_TEMP="$refresh_temp_relative" \
     bash "$checker" "$CANDIDATE_ROOT" "$LIVE_ROOT"; then
  fail "Candidate mapped-worktree post-refresh validation failed."
fi

refresh_complete=true
echo "CANDIDATE_FRONTEND_REFRESH=PASS; config blob matches the exact triggering GitHub commit."
echo "CANDIDATE_FRONTEND_BUILD=PASS; frontend assets=$asset_count; output path remains Candidate-only."
echo "CANDIDATE_PAYMENT_FLOW_READY=true; Staging server live payments remain disabled."
echo "CANDIDATE_FRONTEND_ROLLBACK_BACKUP=PASS; private backup retained at $backup_dir."
echo "NO_API_RESTART=PASS; NO_NGINX_RELOAD=PASS; NO_DATABASE_WRITE=PASS; PRODUCTION_UNTOUCHED=PASS."
