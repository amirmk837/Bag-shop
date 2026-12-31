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
readonly WEB_UPDATE_WRAPPER="/usr/local/sbin/persoona-staging-web-helper-update"
readonly NODE_BIN="/usr/bin/node"
readonly PYTHON_BIN="/usr/bin/python3"
readonly VISUDO_BIN="/usr/sbin/visudo"

fail() {
  printf 'STAGING_RELEASE_TOOLS_INSTALL=FAIL; %s\n' "$1" >&2
  exit 1
}

write_web_helper_update_wrapper() {
  local target="$1"
  cat > "$target" <<'WRAPPER'
#!/usr/bin/env bash
set -Eeuo pipefail
[[ "$EUID" -eq 0 && "${SUDO_USER:-}" == "deploy" ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; restricted deploy invocation required." >&2
  exit 2
}
[[ "$#" -eq 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; one full Staging release SHA is required." >&2
  exit 2
}
readonly release_sha="$1"
readonly release_root="/var/www/persoona-staging-releases/$release_sha"
readonly installer_relative=".github/scripts/install-staging-release-tools-root.sh"
readonly web_helper_relative=".github/scripts/switch-staging-web-root.py"
[[ -d "$release_root" && ! -L "$release_root" ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; exact immutable Staging release is missing." >&2
  exit 2
}
[[ "$(/usr/bin/readlink -f -- "$release_root")" == "$release_root" ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; Staging release path was redirected." >&2
  exit 2
}
readonly deploy_uid="$(/usr/bin/id -u deploy)"
[[ "$(/usr/bin/stat -c '%u' -- "$release_root")" == "$deploy_uid" ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; Staging release owner is invalid." >&2
  exit 2
}
[[ "$(/usr/bin/git -C "$release_root" rev-parse HEAD 2>/dev/null)" == "$release_sha" ]] || {
  echo "STAGING_WEB_HELPER_UPDATE=FAILED; Staging release Git identity does not match." >&2
  exit 2
}
for relative in "$installer_relative" "$web_helper_relative"; do
  source_file="$release_root/$relative"
  [[ -f "$source_file" && ! -L "$source_file" ]] || {
    echo "STAGING_WEB_HELPER_UPDATE=FAILED; required pinned helper source is missing." >&2
    exit 2
  }
  [[ "$(/usr/bin/readlink -f -- "$source_file")" == "$source_file" ]] || {
    echo "STAGING_WEB_HELPER_UPDATE=FAILED; helper source path was redirected." >&2
    exit 2
  }
  [[ "$(/usr/bin/stat -c '%u' -- "$source_file")" == "$deploy_uid" ]] || {
    echo "STAGING_WEB_HELPER_UPDATE=FAILED; helper source owner is invalid." >&2
    exit 2
  }
  expected_blob="$(/usr/bin/git -C "$release_root" rev-parse "$release_sha:$relative" 2>/dev/null)"
  actual_blob="$(/usr/bin/git -C "$release_root" hash-object -- "$relative")"
  [[ "$expected_blob" =~ ^[0-9a-f]{40}$ && "$actual_blob" == "$expected_blob" ]] || {
    echo "STAGING_WEB_HELPER_UPDATE=FAILED; helper source differs from the pinned Git commit." >&2
    exit 2
  }
done
exec /usr/bin/bash "$release_root/$installer_relative" "$release_root" "$release_sha" update-web-helper
WRAPPER
}

[[ "$EUID" -eq 0 ]] || fail "installer must run as root."
[[ -z "${SUDO_USER:-}" || "${SUDO_USER:-}" == "$EXPECTED_CALLER" ]] || fail "installer may only be requested by the Staging deploy account or a direct root administrator."
[[ "$#" -eq 2 || "$#" -eq 3 ]] || fail "expected: <source-directory> <full-source-commit-sha> [update-api-helper|update-web-helper|bootstrap-web-helper-updater]."

source_input="$1"
expected_sha="$2"
mode="${3:-install}"
[[ "$mode" == "install" || "$mode" == "update-api-helper" || "$mode" == "update-web-helper" || "$mode" == "bootstrap-web-helper-updater" ]] || fail "unsupported installer mode."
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
  ".github/scripts/install-staging-release-tools-root.sh"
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

if [[ "$mode" == "bootstrap-web-helper-updater" ]]; then
  [[ "${SUDO_USER:-}" == "$EXPECTED_CALLER" ]] || fail "Web helper updater bootstrap must be requested by the Staging deploy account."
  for protected_directory in /usr/local/libexec /usr/local/sbin /etc/sudoers.d; do
    [[ -d "$protected_directory" && ! -L "$protected_directory" ]] || fail "a fixed system install directory is missing or symbolic."
    [[ "$(readlink -f -- "$protected_directory")" == "$protected_directory" ]] || fail "a fixed system install directory is redirected."
    [[ "$(stat -c '%u' -- "$protected_directory")" == "0" ]] || fail "a fixed system install directory is not root-owned."
    protected_mode="$(stat -c '%a' -- "$protected_directory")"
    [[ "$protected_mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$protected_mode & 0022) == 0 )) || fail "a fixed system install directory is writable by non-root users."
  done
  [[ -d "$INSTALL_ROOT" && ! -L "$INSTALL_ROOT" && "$(stat -c '%u:%g:%a' "$INSTALL_ROOT")" == "0:0:755" ]] || fail "installed Staging helper root is missing or unsafe."
  for existing_file in "$API_WRAPPER" "$WEB_WRAPPER" "$INSTALL_ROOT/switch-staging-api-root.mjs" "$INSTALL_ROOT/switch-staging-web-root.py" "$INSTALL_ROOT/nginx-staging-root.py"; do
    [[ -f "$existing_file" && ! -L "$existing_file" ]] || fail "an existing root-owned Staging release helper is missing or unsafe."
    [[ "$(stat -c '%u:%g' "$existing_file")" == "0:0" ]] || fail "an existing Staging release helper is not root-owned."
  done
  [[ "$(stat -c '%u:%g:%a' "$API_WRAPPER")" == "0:0:755" && "$(stat -c '%u:%g:%a' "$WEB_WRAPPER")" == "0:0:755" ]] || fail "existing Staging switch wrappers have unsafe modes."
  [[ -f "$SUDOERS_FILE" && ! -L "$SUDOERS_FILE" && "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "existing Staging release sudoers file is missing or unsafe."
  "$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "existing Staging release sudoers file failed validation."
  for required_rule in \
    "Defaults!/usr/local/sbin/persoona-staging-api-release-switch env_reset" \
    "Defaults!/usr/local/sbin/persoona-staging-web-release-switch env_reset" \
    "Defaults!/usr/sbin/nginx env_reset" \
    "deploy ALL=(root) NOPASSWD: /usr/sbin/nginx -T" \
    "deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-api-release-switch activate *, /usr/local/sbin/persoona-staging-api-release-switch rollback *" \
    "deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-web-release-switch activate *, /usr/local/sbin/persoona-staging-web-release-switch rollback *"; do
    [[ "$(grep -Fxc -- "$required_rule" "$SUDOERS_FILE" || true)" == "1" ]] || fail "existing Staging sudoers allowlist differs from the reviewed baseline."
  done

  bootstrap_dir="$(mktemp -d /usr/local/sbin/.persoona-staging-web-updater-bootstrap.XXXXXX)"
  temporary_sudoers="$(mktemp /etc/sudoers.d/.persoona-staging-web-updater.XXXXXX)"
  chmod 700 "$bootstrap_dir"
  chown root:root "$bootstrap_dir"
  cleanup_web_updater_bootstrap() {
    bootstrap_status=$?
    rm -f -- "$temporary_sudoers"
    rm -rf -- "$bootstrap_dir"
    exit "$bootstrap_status"
  }
  trap cleanup_web_updater_bootstrap EXIT
  candidate_wrapper="$bootstrap_dir/persoona-staging-web-helper-update"
  write_web_helper_update_wrapper "$candidate_wrapper"
  /usr/bin/bash -n "$candidate_wrapper" || fail "generated Web updater wrapper failed Bash syntax validation."
  chown root:root "$candidate_wrapper"
  chmod 755 "$candidate_wrapper"

  if [[ -e "$WEB_UPDATE_WRAPPER" || -L "$WEB_UPDATE_WRAPPER" ]]; then
    [[ -f "$WEB_UPDATE_WRAPPER" && ! -L "$WEB_UPDATE_WRAPPER" ]] || fail "existing Web updater wrapper is symbolic or not a regular file."
    [[ "$(stat -c '%u:%g:%a:%h' "$WEB_UPDATE_WRAPPER")" == "0:0:755:1" ]] || fail "existing Web updater wrapper has unsafe ownership, mode or link count."
    cmp -s "$candidate_wrapper" "$WEB_UPDATE_WRAPPER" || fail "existing Web updater wrapper differs from the reviewed fixed implementation."
  fi

  install -o root -g root -m 440 "$SUDOERS_FILE" "$temporary_sudoers"
  env_rule="Defaults!$WEB_UPDATE_WRAPPER env_reset"
  command_rule="deploy ALL=(root) NOPASSWD: $WEB_UPDATE_WRAPPER *"
  inspect_rule="deploy ALL=(root) NOPASSWD: $WEB_WRAPPER inspect *"
  env_count="$(grep -Fxc -- "$env_rule" "$temporary_sudoers" || true)"
  command_count="$(grep -Fxc -- "$command_rule" "$temporary_sudoers" || true)"
  inspect_count="$(grep -Fxc -- "$inspect_rule" "$temporary_sudoers" || true)"
  [[ "$env_count" == "0" || "$env_count" == "1" ]] || fail "Web updater sudoers environment rule is duplicated."
  [[ "$command_count" == "0" || "$command_count" == "1" ]] || fail "Web updater sudoers command rule is duplicated."
  [[ "$inspect_count" == "0" || "$inspect_count" == "1" ]] || fail "Web inspect sudoers command rule is duplicated."
  if [[ "$env_count" == "0" ]]; then printf '%s\n' "$env_rule" >> "$temporary_sudoers"; fi
  if [[ "$command_count" == "0" ]]; then printf '%s\n' "$command_rule" >> "$temporary_sudoers"; fi
  if [[ "$inspect_count" == "0" ]]; then printf '%s\n' "$inspect_rule" >> "$temporary_sudoers"; fi
  chown root:root "$temporary_sudoers"
  chmod 440 "$temporary_sudoers"
  "$VISUDO_BIN" -cf "$temporary_sudoers" >/dev/null || fail "new Web updater sudoers rules failed visudo validation."

  if [[ ! -e "$WEB_UPDATE_WRAPPER" ]]; then mv -- "$candidate_wrapper" "$WEB_UPDATE_WRAPPER"; fi
  mv -- "$temporary_sudoers" "$SUDOERS_FILE"
  temporary_sudoers=""
  "$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Web updater sudoers failed final validation."
  [[ "$(stat -c '%u:%g:%a:%h' "$WEB_UPDATE_WRAPPER")" == "0:0:755:1" ]] || fail "installed Web updater wrapper ownership/mode check failed."
  [[ "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed Web updater sudoers ownership/mode check failed."

  echo "STAGING_RELEASE_TOOLS_BOOTSTRAP=PASS"
  echo "STAGING_RELEASE_TOOLS_SOURCE_SHA=$expected_sha"
  echo "STAGING_RELEASE_WEB_HELPER_UPDATE_WRAPPER=$WEB_UPDATE_WRAPPER"
  echo "STAGING_RELEASE_WEB_HELPER_UPDATE_SUDOERS=PASS"
  echo "STAGING_RELEASE_HOST_MUTATION=ROOT_WRAPPER_AND_ONE_EXACT_SUDOERS_RULE_ONLY; no service restart, Nginx reload, pointer change, database operation or payment request."
  exit 0
fi

if [[ "$mode" == "update-api-helper" || "$mode" == "update-web-helper" ]]; then
  # Root-only atomic helper updates. The Web mode also adds one exact, read-only sudoers command.
  [[ -d /usr/local/libexec && ! -L /usr/local/libexec ]] || fail "system libexec parent is missing or symbolic."
  [[ "$(stat -c '%u' /usr/local/libexec)" == "0" ]] || fail "system libexec parent is not root-owned."
  parent_mode="$(stat -c '%a' /usr/local/libexec)"
  [[ "$parent_mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$parent_mode & 0022) == 0 )) || fail "system libexec parent is writable by group or other users."
  [[ -d "$INSTALL_ROOT" && ! -L "$INSTALL_ROOT" ]] || fail "installed release helper root is missing or symbolic."
  [[ "$(readlink -f -- "$INSTALL_ROOT")" == "$INSTALL_ROOT" ]] || fail "installed release helper root is redirected."
  [[ "$(stat -c '%u:%g:%a' "$INSTALL_ROOT")" == "0:0:755" ]] || fail "installed release helper root ownership/mode is invalid."
  [[ -f "$API_WRAPPER" && ! -L "$API_WRAPPER" && "$(stat -c '%u:%g:%a' "$API_WRAPPER")" == "0:0:755" ]] || fail "installed API wrapper is missing or unsafe."
  [[ -f "$WEB_WRAPPER" && ! -L "$WEB_WRAPPER" && "$(stat -c '%u:%g:%a' "$WEB_WRAPPER")" == "0:0:755" ]] || fail "installed Web wrapper is missing or unsafe."
  [[ -f "$WEB_UPDATE_WRAPPER" && ! -L "$WEB_UPDATE_WRAPPER" && "$(stat -c '%u:%g:%a:%h' "$WEB_UPDATE_WRAPPER")" == "0:0:755:1" ]] || fail "installed Web helper updater wrapper is missing or unsafe."
  [[ -f "$SUDOERS_FILE" && ! -L "$SUDOERS_FILE" && "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed release sudoers file is missing or unsafe."
  "$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Staging release sudoers fragment failed validation."
  [[ "$(grep -Fxc -- "Defaults!$WEB_UPDATE_WRAPPER env_reset" "$SUDOERS_FILE" || true)" == "1" ]] || fail "Web helper updater environment sudoers rule is missing."
  [[ "$(grep -Fxc -- "deploy ALL=(root) NOPASSWD: $WEB_UPDATE_WRAPPER *" "$SUDOERS_FILE" || true)" == "1" ]] || fail "Web helper updater sudoers command rule is missing."
  for required_rule in \
    "Defaults!/usr/local/sbin/persoona-staging-api-release-switch env_reset" \
    "Defaults!$WEB_WRAPPER env_reset" \
    "Defaults!/usr/sbin/nginx env_reset" \
    "deploy ALL=(root) NOPASSWD: /usr/sbin/nginx -T" \
    "deploy ALL=(root) NOPASSWD: $API_WRAPPER activate *, $API_WRAPPER rollback *" \
    "deploy ALL=(root) NOPASSWD: $WEB_WRAPPER activate *, $WEB_WRAPPER rollback *"; do
    [[ "$(grep -Fxc -- "$required_rule" "$SUDOERS_FILE" || true)" == "1" ]] || fail "existing Staging sudoers allowlist differs from the reviewed baseline."
  done
  inspect_rule="deploy ALL=(root) NOPASSWD: $WEB_WRAPPER inspect *"
  inspect_count="$(grep -Fxc -- "$inspect_rule" "$SUDOERS_FILE" || true)"
  [[ "$inspect_count" == "0" || "$inspect_count" == "1" ]] || fail "Web inspect sudoers command rule is duplicated."

  if [[ "$mode" == "update-api-helper" ]]; then
    target_helper="$INSTALL_ROOT/switch-staging-api-root.mjs"
    source_helper="$source_root/.github/scripts/switch-staging-api-root.mjs"
    update_prefix="/usr/local/libexec/.persoona-staging-api-helper-update.XXXXXX"
    new_name="api.new.mjs"
    original_name="api.original"
    update_label="API_HELPER_ONLY"
    mutation_label="API_HELPER_FILE_ONLY"
    [[ -f "$target_helper" && ! -L "$target_helper" ]] || fail "installed API helper is missing or symbolic."
  else
    target_helper="$INSTALL_ROOT/switch-staging-web-root.py"
    source_helper="$source_root/.github/scripts/switch-staging-web-root.py"
    update_prefix="/usr/local/libexec/.persoona-staging-web-helper-update.XXXXXX"
    new_name="web.new.py"
    original_name="web.original"
    update_label="WEB_HELPER_ONLY"
    mutation_label="WEB_HELPER_FILE_ONLY"
    [[ -f "$target_helper" && ! -L "$target_helper" ]] || fail "installed Web helper is missing or symbolic."
    nginx_parser="$INSTALL_ROOT/nginx-staging-root.py"
    [[ -f "$nginx_parser" && ! -L "$nginx_parser" ]] || fail "installed Web helper's Nginx parser is missing or symbolic."
    [[ "$(stat -c '%u:%g:%a:%h' "$nginx_parser")" == "0:0:644:1" ]] || fail "installed Web helper's Nginx parser has unsafe ownership, mode or link count."
  fi
  [[ "$(stat -c '%u:%g:%a:%h' "$target_helper")" == "0:0:644:1" ]] || fail "installed helper has unsafe ownership, mode or link count."

  update_tmp="$(mktemp -d "$update_prefix")"
  chmod 700 "$update_tmp"
  chown root:root "$update_tmp"
  new_helper="$update_tmp/$new_name"
  original_helper="$update_tmp/$original_name"
  helper_updated=false
  sudoers_tmp=""
  cleanup_helper_update() {
    update_status=$?
    if [[ "$update_status" -ne 0 && "$helper_updated" == "true" && -f "$original_helper" ]]; then
      mv -- "$original_helper" "$target_helper"
    fi
    [[ -z "$sudoers_tmp" ]] || rm -f -- "$sudoers_tmp"
    rm -rf -- "$update_tmp"
    exit "$update_status"
  }
  trap cleanup_helper_update EXIT

  install -o root -g root -m 644 "$source_helper" "$new_helper"
  if [[ "$mode" == "update-api-helper" ]]; then
    "$NODE_BIN" --check "$new_helper" || fail "updated API helper failed Node syntax validation."
  else
    "$PYTHON_BIN" -c 'import pathlib,sys; compile(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"), sys.argv[1], "exec")' "$new_helper" ||
      fail "updated Web helper failed Python syntax validation."
  fi
  install -o root -g root -m 644 "$target_helper" "$original_helper"

  helper_updated=true
  mv -- "$new_helper" "$target_helper"
  cmp -s "$source_helper" "$target_helper" || fail "updated helper readback mismatch."
  [[ "$(stat -c '%u:%g:%a:%h' "$target_helper")" == "0:0:644:1" ]] || fail "updated helper ownership/mode verification failed."

  if [[ "$mode" == "update-web-helper" ]]; then
    [[ -d /etc/sudoers.d && ! -L /etc/sudoers.d ]] || fail "sudoers include directory is missing or symbolic."
    sudoers_dir_meta="$(stat -c '%u:%g:%a' /etc/sudoers.d)"
    [[ "$sudoers_dir_meta" == "0:0:750" || "$sudoers_dir_meta" == "0:0:755" ]] ||
      fail "sudoers include directory ownership/mode is unsafe."
    if [[ "$inspect_count" == "0" ]]; then
      sudoers_tmp="$(mktemp /etc/sudoers.d/.persoona-staging-web-inspect.XXXXXX)"
      install -o root -g root -m 440 "$SUDOERS_FILE" "$sudoers_tmp"
      printf '%s\n' "$inspect_rule" >> "$sudoers_tmp"
      chown root:root "$sudoers_tmp"
      chmod 440 "$sudoers_tmp"
      "$VISUDO_BIN" -cf "$sudoers_tmp" >/dev/null || fail "new read-only Web inspect sudoers rule failed visudo validation."
      mv -- "$sudoers_tmp" "$SUDOERS_FILE"
      sudoers_tmp=""
    fi
    "$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Web inspect sudoers fragment failed final validation."
    [[ "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed Web inspect sudoers ownership/mode check failed."
    [[ "$(grep -Fxc -- "$inspect_rule" "$SUDOERS_FILE" || true)" == "1" ]] || fail "installed Web inspect sudoers command rule readback failed."
    update_label="WEB_HELPER_AND_INSPECT_SUDOERS"
    mutation_label="WEB_HELPER_AND_ONE_READ_ONLY_INSPECT_SUDOERS_RULE"
  fi

  trap - EXIT
  [[ -z "$sudoers_tmp" ]] || rm -f -- "$sudoers_tmp"
  rm -rf -- "$update_tmp"
  echo "STAGING_RELEASE_TOOLS_UPDATE=PASS"
  echo "STAGING_RELEASE_TOOLS_SOURCE_SHA=$expected_sha"
  echo "STAGING_RELEASE_TOOLS_UPDATED=$update_label"
  echo "STAGING_RELEASE_TOOLS_HOST_MUTATION=$mutation_label; no service restart, Nginx reload, pointer change, database operation or payment request."
  if [[ "$mode" == "update-web-helper" ]]; then
    echo "STAGING_WEB_INSPECT_SUDOERS=PASS; exact inspect command only."
  fi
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
temporary_web_update_wrapper=""
temporary_sudoers=""
installed_root=false
installed_api=false
installed_web=false
installed_web_update_wrapper=false
installed_sudoers=false
created_releases_root=false

cleanup() {
  status=$?
  if [[ "$status" -ne 0 ]]; then
    [[ "$installed_sudoers" != "true" ]] || rm -f -- "$SUDOERS_FILE"
    [[ "$installed_web_update_wrapper" != "true" ]] || rm -f -- "$WEB_UPDATE_WRAPPER"
    [[ "$installed_web" != "true" ]] || rm -f -- "$WEB_WRAPPER"
    [[ "$installed_api" != "true" ]] || rm -f -- "$API_WRAPPER"
    [[ "$installed_root" != "true" ]] || rm -rf -- "$INSTALL_ROOT"
    if [[ "$created_releases_root" == "true" ]]; then
      rmdir -- "$RELEASES_ROOT" 2>/dev/null || true
    fi
  fi
  for temporary in "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_web_update_wrapper" "$temporary_sudoers"; do
    [[ -z "$temporary" ]] || rm -f -- "$temporary"
  done
  [[ -z "$temporary_root" || ! -d "$temporary_root" ]] || rm -rf -- "$temporary_root"
  exit "$status"
}
trap cleanup EXIT

temporary_root="$(mktemp -d /usr/local/libexec/.persoona-staging-release-install.XXXXXX)"
temporary_api_wrapper="$(mktemp /usr/local/sbin/.persoona-staging-api-switch.XXXXXX)"
temporary_web_wrapper="$(mktemp /usr/local/sbin/.persoona-staging-web-switch.XXXXXX)"
temporary_web_update_wrapper="$(mktemp /usr/local/sbin/.persoona-staging-web-updater.XXXXXX)"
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
write_web_helper_update_wrapper "$temporary_web_update_wrapper"
/usr/bin/bash -n "$temporary_web_update_wrapper" || fail "generated Web updater wrapper failed Bash syntax validation."

/usr/bin/chown root:root "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_web_update_wrapper"
/usr/bin/chmod 755 "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_web_update_wrapper"

cat > "$temporary_sudoers" <<'SUDOERS'
# Staging-only release pointer switches. The wrappers validate exact actions,
# full commit SHA/snapshot ID, fixed paths and deploy caller before any mutation.
# Additional direct commands are limited to read-only Nginx configuration and
# the exact snapshot-inspection action; no reload, restart or arbitrary shell.
Defaults!/usr/local/sbin/persoona-staging-api-release-switch env_reset
Defaults!/usr/local/sbin/persoona-staging-web-release-switch env_reset
Defaults!/usr/local/sbin/persoona-staging-web-helper-update env_reset
Defaults!/usr/sbin/nginx env_reset
deploy ALL=(root) NOPASSWD: /usr/sbin/nginx -T
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-api-release-switch activate *, /usr/local/sbin/persoona-staging-api-release-switch rollback *
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-web-release-switch activate *, /usr/local/sbin/persoona-staging-web-release-switch rollback *
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-web-release-switch inspect *
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-web-helper-update *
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
mv -- "$temporary_web_update_wrapper" "$WEB_UPDATE_WRAPPER"
installed_web_update_wrapper=true
mv -- "$temporary_sudoers" "$SUDOERS_FILE"
installed_sudoers=true

"$VISUDO_BIN" -cf "$SUDOERS_FILE" >/dev/null || fail "installed Staging release sudoers fragment failed final validation."
[[ "$(stat -c '%u:%g:%a' "$INSTALL_ROOT")" == "0:0:755" ]] || fail "installed helper root ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$API_WRAPPER")" == "0:0:755" ]] || fail "installed API wrapper ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$WEB_WRAPPER")" == "0:0:755" ]] || fail "installed Web wrapper ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a:%h' "$WEB_UPDATE_WRAPPER")" == "0:0:755:1" ]] || fail "installed Web updater wrapper ownership/mode verification failed."
[[ "$(stat -c '%u:%g:%a' "$SUDOERS_FILE")" == "0:0:440" ]] || fail "installed sudoers ownership/mode verification failed."

echo "STAGING_RELEASE_TOOLS_INSTALL=PASS"
echo "STAGING_RELEASE_TOOLS_SOURCE_SHA=$expected_sha"
echo "STAGING_RELEASE_TOOLS_ROOT=$INSTALL_ROOT"
echo "STAGING_RELEASE_API_WRAPPER=$API_WRAPPER"
echo "STAGING_RELEASE_WEB_WRAPPER=$WEB_WRAPPER"
echo "STAGING_RELEASE_WEB_HELPER_UPDATE_WRAPPER=$WEB_UPDATE_WRAPPER"
echo "STAGING_RELEASE_SUDOERS=PASS"
echo "STAGING_RELEASE_HOST_MUTATION=INSTALL_ONLY; no service restart, Nginx reload, pointer change or database operation was performed."
trap - EXIT
rm -f -- "$temporary_api_wrapper" "$temporary_web_wrapper" "$temporary_sudoers"
