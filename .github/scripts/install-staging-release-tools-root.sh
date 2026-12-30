#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
PATH="/usr/sbin:/usr/bin:/sbin:/bin"
export PATH

readonly EXPECTED_CALLER="deploy"
readonly RELEASES_ROOT="/var/www/persoona-staging-releases"
readonly INSTALL_ROOT="/usr/local/libexec/persoona-staging-release"
readonly SUDOERS_FILE="/etc/sudoers.d/persoona-staging-release-switch"
readonly API_WRAPPER="/usr/local/sbin/persoona-staging-api-release-switch"
readonly WEB_WRAPPER="/usr/local/sbin/persoona-staging-web-release-switch"
readonly NODE_BIN="/usr/bin/node"
readonly PYTHON_BIN="/usr/bin/python3"
readonly VISUDO_BIN="/usr/sbin/visudo"

fail() {
  printf 'STAGING_RELEASE_TOOLS_INSTALL=FAIL; %s\n' "$1" >&2
  exit 1
}

[[ "$EUID" -eq 0 ]] || fail "installer must run as root."
[[ -z "${SUDO_USER:-}" || "${SUDO_USER:-}" == "$EXPECTED_CALLER" ]] || fail "installer may only be requested by the Staging deploy account or a direct root administrator."
[[ "$#" -eq 2 || "$#" -eq 3 ]] || fail "expected: <source-directory> <full-source-commit-sha> [update-api-helper]."

source_input="$1"
expected_sha="$2"
mode="${3:-install}"
[[ "$mode" == "install" || "$mode" == "update-api-helper" ]] || fail "unsupported installer mode."
[[ "$expected_sha" =~ ^[0-9a-f]{40}$ ]] || fail "source commit must be a full 40-character SHA."
[[ "$source_input" == /* && "$source_input" != *$'\n'* ]] || fail "source directory must be an absolute path."
[[ -d "$source_input" && ! -L "$source_input" ]] || fail "source directory is missing or symbolic."
source_root="$(readlink -f -- "$source_input")"
[[ "$source_root" == "$source_input" ]] || fail "source directory resolves outside its exact path."
[[ "$source_root" == "/var/www/persoona-staging-releases/$expected_sha" ]] ||
  fail "installer source must be the exact SHA-addressed immutable Staging release."
case "$source_root" in
  /var/www/persoona|/var/www/persoona/*)
    fail "Production source paths are explicitly denied."
    ;;
esac

for executable in "$NODE_BIN" "$PYTHON_BIN" "$VISUDO_BIN" /usr/bin/git /usr/bin/id /usr/bin/stat /usr/bin/readlink /usr/bin/grep /usr/bin/head /usr/bin/mktemp /usr/bin/install /usr/bin/mv /usr/bin/cmp /usr/bin/chmod /usr/bin/chown /usr/bin/rm /usr/bin/rmdir /usr/bin/cat /usr/bin/awk; do
  [[ -x "$executable" ]] || fail "a fixed-path installer utility is unavailable."
done

if [[ -d "$source_root/.git" || -f "$source_root/.git" ]]; then
  actual_sha="$(git -C "$source_root" rev-parse HEAD 2>/dev/null || true)"
  [[ "$actual_sha" == "$expected_sha" ]] || fail "Git source HEAD does not match the requested release commit."
else
  fail "source directory must be an exact Git worktree for the reviewed commit."
fi
deploy_uid="$(id -u "$EXPECTED_CALLER" 2>/dev/null || true)"
[[ "$deploy_uid" =~ ^[1-9][0-9]*$ ]] || fail "dedicated Staging deploy account is unavailable."
[[ "$(stat -c '%u' -- "$source_root")" == "$deploy_uid" ]] ||
  fail "immutable release source directory is not owned by the Staging deploy account."

readonly SOURCE_FILES=(
  ".github/scripts/switch-staging-api-root.mjs"
  ".github/scripts/staging-release-context.mjs"
  ".github/scripts/switch-staging-web-root.py"
  ".github/scripts/nginx-staging-root.py"
)

for relative in "${SOURCE_FILES[@]}"; do
  source_file="$source_root/$relative"
  [[ -f "$source_file" && ! -L "$source_file" ]] || fail "a required Staging release helper is missing or symbolic."
  [[ "$(readlink -f -- "$source_file")" == "$source_file" ]] || fail "a helper source path is redirected."
  [[ "$(stat -c '%u' -- "$source_file")" == "$deploy_uid" ]] || fail "helper source file is not owned by the Staging deploy account."
  expected_blob="$(git -C "$source_root" rev-parse "$expected_sha:$relative" 2>/dev/null || true)"
  actual_blob="$(git -C "$source_root" hash-object -- "$relative" 2>/dev/null || true)"
  [[ "$expected_blob" =~ ^[0-9a-f]{40}$ && "$actual_blob" == "$expected_blob" ]] ||
    fail "helper source file differs from the exact reviewed Git commit: $relative"
done

if [[ "$mode" == "update-api-helper" ]]; then
  # A narrowly scoped, root-only update path for the API switch implementation.
  # It preserves the installed wrappers, sudoers rules and Web helper unchanged.
  [[ -d "$INSTALL_ROOT" && ! -L "$INSTALL_ROOT" ]] || fail "installed release helper root is missing or symbolic."
  [[ "$(readlink -f -- "$INSTALL_ROOT")" == "$INSTALL_ROOT" ]] || fail "installed release helper root is redirected."
  [[ "$(stat -c '%u:%g:%a' "$INSTALL_ROOT")" == "0:0:755" ]] || fail "installed release helper root ownership/mode is invalid."
  [[ -f "$API_WRAPPER" && ! -L "$API_WRAPPER" && "$(stat -c '%u:%g:%a' "$API_WRAPPER")" == "0:0:755" ]] || fail "installed API wrapper is missing or unsafe."
  [[ -f "$WEB_WRAPPER" && ! -L "$WEB_WRAPPER" && "$(stat -c '%u:%g:%a' "$WEB_WRAPPER")" == "0:0:755" ]] || fail "installed Web wrapper is missing or unsafe."
  [[ -f "$SUDOERS_FILE" && ! -L "$SUDOERS_FILE" && "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed release sudoers file is missing or unsafe."
  "$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Staging release sudoers fragment failed validation."

  readonly API_HELPER="$INSTALL_ROOT/switch-staging-api-root.mjs"
  readonly CONTEXT_HELPER="$INSTALL_ROOT/staging-release-context.mjs"
  for target_file in "$API_HELPER" "$CONTEXT_HELPER"; do
    [[ -f "$target_file" && ! -L "$target_file" ]] || fail "an installed API helper is missing or symbolic."
    [[ "$(stat -c '%u:%g:%a:%h' "$target_file")" == "0:0:644:1" ]] || fail "an installed API helper has unsafe ownership, mode or link count."
  done

  update_tmp="$(mktemp -d /usr/local/libexec/.persoona-staging-api-helper-update.XXXXXX)"
  chmod 700 "$update_tmp"
  chown root:root "$update_tmp"
  api_updated=false
  context_updated=false
  cleanup_api_update() {
    update_status=$?
    if [[ "$update_status" -ne 0 ]]; then
      if [[ "$api_updated" == "true" && -f "$update_tmp/api.original" ]]; then
        install -o root -g root -m 644 "$update_tmp/api.original" "$API_HELPER"
      fi
      if [[ "$context_updated" == "true" && -f "$update_tmp/context.original" ]]; then
        install -o root -g root -m 644 "$update_tmp/context.original" "$CONTEXT_HELPER"
      fi
    fi
    rm -rf -- "$update_tmp"
    exit "$update_status"
  }
  trap cleanup_api_update EXIT

  install -o root -g root -m 644 "$source_root/.github/scripts/switch-staging-api-root.mjs" "$update_tmp/api.new"
  install -o root -g root -m 644 "$source_root/.github/scripts/staging-release-context.mjs" "$update_tmp/context.new"
  "$NODE_BIN" --check "$update_tmp/api.new" || fail "updated API helper failed Node syntax validation."
  "$NODE_BIN" --check "$update_tmp/context.new" || fail "updated Staging release context failed Node syntax validation."
  install -o root -g root -m 644 "$API_HELPER" "$update_tmp/api.original"
  install -o root -g root -m 644 "$CONTEXT_HELPER" "$update_tmp/context.original"

  mv -- "$update_tmp/api.new" "$API_HELPER"
  api_updated=true
  mv -- "$update_tmp/context.new" "$CONTEXT_HELPER"
  context_updated=true
  cmp -s "$source_root/.github/scripts/switch-staging-api-root.mjs" "$API_HELPER" || fail "updated API helper readback mismatch."
  cmp -s "$source_root/.github/scripts/staging-release-context.mjs" "$CONTEXT_HELPER" || fail "updated release context readback mismatch."
  [[ "$(stat -c '%u:%g:%a:%h' "$API_HELPER")" == "0:0:644:1" ]] || fail "updated API helper ownership/mode verification failed."
  [[ "$(stat -c '%u:%g:%a:%h' "$CONTEXT_HELPER")" == "0:0:644:1" ]] || fail "updated API context ownership/mode verification failed."

  trap - EXIT
  rm -rf -- "$update_tmp"
  echo "STAGING_RELEASE_TOOLS_UPDATE=PASS"
  echo "STAGING_RELEASE_TOOLS_SOURCE_SHA=$expected_sha"
  echo "STAGING_RELEASE_TOOLS_UPDATED=API_HELPER_AND_CONTEXT_ONLY"
  echo "STAGING_RELEASE_TOOLS_HOST_MUTATION=HELPER_FILES_ONLY; no service restart, Nginx reload, pointer change, database operation or payment request."
  exit 0
fi

[[ ! -e "$INSTALL_ROOT" && ! -L "$INSTALL_ROOT" ]] || fail "release helper install root already exists; replacement requires a separately reviewed uninstall/update."
[[ ! -e "$API_WRAPPER" && ! -L "$API_WRAPPER" ]] || fail "API switch wrapper already exists."
[[ ! -e "$WEB_WRAPPER" && ! -L "$WEB_WRAPPER" ]] || fail "Web switch wrapper already exists."
[[ ! -e "$SUDOERS_FILE" && ! -L "$SUDOERS_FILE" ]] || fail "release switch sudoers file already exists."
for protected_directory in /usr/local/libexec /usr/local/sbin /etc/sudoers.d; do
  [[ -d "$protected_directory" && ! -L "$protected_directory" ]] ||
    fail "a fixed system install directory is missing or symbolic."
  [[ "$(readlink -f -- "$protected_directory")" == "$protected_directory" ]] ||
    fail "a fixed system install directory resolves outside its approved path."
  [[ "$(stat -c '%u' -- "$protected_directory")" == "0" ]] ||
    fail "a fixed system install directory is not root-owned."
  mode="$(stat -c '%a' -- "$protected_directory")"
  [[ "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 0022) == 0 )) ||
    fail "a fixed system install directory is writable by non-root users."
done

# /var/www is the shared deployment tree: deploy must retain ownership so it
# can publish immutable Staging releases. It must remain a real, non-writable
# by group/other directory; Production paths are never modified here.
protected_directory="/var/www"
[[ -d "$protected_directory" && ! -L "$protected_directory" ]] ||
  fail "the shared deployment root is missing or symbolic."
[[ "$(readlink -f -- "$protected_directory")" == "$protected_directory" ]] ||
  fail "the shared deployment root resolves outside its approved path."
[[ "$(stat -c '%u' -- "$protected_directory")" == "$deploy_uid" ]] ||
  fail "the shared deployment root must remain owned by the Staging deploy account."
mode="$(stat -c '%a' -- "$protected_directory")"
[[ "$mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 0022) == 0 )) ||
  fail "the shared deployment root is writable by group or other users."
create_releases_root=false
if [[ -e "$RELEASES_ROOT" || -L "$RELEASES_ROOT" ]]; then
  [[ -d "$RELEASES_ROOT" && ! -L "$RELEASES_ROOT" ]] ||
    fail "Staging releases root exists but is not a real directory."
  [[ "$(stat -c '%u:%g:%a' "$RELEASES_ROOT")" == "$deploy_uid:$(id -g "$EXPECTED_CALLER"):755" ]] ||
    fail "existing Staging releases root is not owned by deploy with mode 755."
else
  create_releases_root=true
fi
[[ -d /etc/sudoers.d && ! -L /etc/sudoers.d ]] || fail "sudoers include directory is missing or symbolic."

temporary_root=""
temporary_api_wrapper=""
temporary_web_wrapper=""
temporary_sudoers=""
installed_root=false
installed_api=false
installed_web=false
installed_sudoers=false
created_releases_root=false

cleanup() {
  status=$?
  if [[ "$status" -ne 0 ]]; then
    [[ "$installed_sudoers" != "true" ]] || rm -f -- "$SUDOERS_FILE"
    [[ "$installed_web" != "true" ]] || rm -f -- "$WEB_WRAPPER"
    [[ "$installed_api" != "true" ]] || rm -f -- "$API_WRAPPER"
    [[ "$installed_root" != "true" ]] || rm -rf -- "$INSTALL_ROOT"
    if [[ "$created_releases_root" == "true" ]]; then
      rmdir -- "$RELEASES_ROOT" 2>/dev/null || true
    fi
  fi
  for temporary in "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_sudoers"; do
    [[ -z "$temporary" ]] || rm -f -- "$temporary"
  done
  [[ -z "$temporary_root" || ! -d "$temporary_root" ]] || rm -rf -- "$temporary_root"
  exit "$status"
}
trap cleanup EXIT

temporary_root="$(mktemp -d /usr/local/libexec/.persoona-staging-release-install.XXXXXX)"
temporary_api_wrapper="$(mktemp /usr/local/sbin/.persoona-staging-api-switch.XXXXXX)"
temporary_web_wrapper="$(mktemp /usr/local/sbin/.persoona-staging-web-switch.XXXXXX)"
temporary_sudoers="$(mktemp /etc/sudoers.d/.persoona-staging-release-switch.XXXXXX)"

if [[ "$create_releases_root" == "true" ]]; then
  /usr/bin/install -d -o "$EXPECTED_CALLER" -g "$EXPECTED_CALLER" -m 755 "$RELEASES_ROOT"
  created_releases_root=true
  [[ "$(stat -c '%u:%g:%a' "$RELEASES_ROOT")" == "$deploy_uid:$(id -g "$EXPECTED_CALLER"):755" ]] ||
    fail "Staging releases root ownership/mode creation check failed."
fi

/usr/bin/install -d -o root -g root -m 755 "$temporary_root"
for relative in "${SOURCE_FILES[@]}"; do
  name="${relative##*/}"
  /usr/bin/install -o root -g root -m 644 "$source_root/$relative" "$temporary_root/$name"
done

cat > "$temporary_api_wrapper" <<'WRAPPER'
#!/usr/bin/env bash
set -Eeuo pipefail
[[ "$EUID" -eq 0 && "${SUDO_USER:-}" == "deploy" ]] || {
  echo "STAGING_API_RELEASE_SWITCH=FAILED; restricted deploy invocation required." >&2
  exit 2
}
exec /usr/bin/node /usr/local/libexec/persoona-staging-release/switch-staging-api-root.mjs "$@"
WRAPPER

cat > "$temporary_web_wrapper" <<'WRAPPER'
#!/usr/bin/env bash
set -Eeuo pipefail
[[ "$EUID" -eq 0 && "${SUDO_USER:-}" == "deploy" ]] || {
  echo "STAGING_WEB_RELEASE_SWITCH=FAILED; restricted deploy invocation required." >&2
  exit 2
}
exec /usr/bin/python3 /usr/local/libexec/persoona-staging-release/switch-staging-web-root.py "$@"
WRAPPER

/usr/bin/chown root:root "$temporary_api_wrapper" "$temporary_web_wrapper"
/usr/bin/chmod 755 "$temporary_api_wrapper" "$temporary_web_wrapper"

cat > "$temporary_sudoers" <<'SUDOERS'
# Staging-only release pointer switches. The wrappers validate exact actions,
# full commit SHA/snapshot ID, fixed paths and deploy caller before any mutation.
# The only additional direct command is a read-only effective Nginx config dump;
# no syntax-check, reload, restart, or arbitrary shell access is granted.
Defaults!/usr/local/sbin/persoona-staging-api-release-switch env_reset
Defaults!/usr/local/sbin/persoona-staging-web-release-switch env_reset
Defaults!/usr/sbin/nginx env_reset
deploy ALL=(root) NOPASSWD: /usr/sbin/nginx -T
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-api-release-switch activate *, /usr/local/sbin/persoona-staging-api-release-switch rollback *
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-web-release-switch activate *, /usr/local/sbin/persoona-staging-web-release-switch rollback *
SUDOERS

/usr/bin/chown root:root "$temporary_sudoers"
/usr/bin/chmod 440 "$temporary_sudoers"
"$VISUDO_BIN" -cf "$temporary_sudoers" >/dev/null || fail "new Staging release sudoers fragment failed visudo validation."

mv -- "$temporary_root" "$INSTALL_ROOT"
installed_root=true
mv -- "$temporary_api_wrapper" "$API_WRAPPER"
installed_api=true
mv -- "$temporary_web_wrapper" "$WEB_WRAPPER"
installed_web=true
mv -- "$temporary_sudoers" "$SUDOERS_FILE"
installed_sudoers=true

"$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Staging release sudoers fragment failed final validation."
[[ "$(stat -c '%u:%g:%a' "$INSTALL_ROOT")" == "0:0:755" ]] || fail "installed helper root ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$API_WRAPPER")" == "0:0:755" ]] || fail "installed API wrapper ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$WEB_WRAPPER")" == "0:0:755" ]] || fail "installed Web wrapper ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed sudoers ownership/mode verification failed."

echo "STAGING_RELEASE_TOOLS_INSTALL=PASS"
echo "STAGING_RELEASE_TOOLS_SOURCE_SHA=$expected_sha"
echo "STAGING_RELEASE_TOOLS_ROOT=$INSTALL_ROOT"
echo "STAGING_RELEASE_API_WRAPPER=$API_WRAPPER"
echo "STAGING_RELEASE_WEB_WRAPPER=$WEB_WRAPPER"
echo "STAGING_RELEASE_SUDOERS=PASS"
echo "STAGING_RELEASE_HOST_MUTATION=INSTALL_ONLY; no service restart, Nginx reload, pointer change or database operation was performed."
trap - EXIT
rm -f -- "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_sudoers"
