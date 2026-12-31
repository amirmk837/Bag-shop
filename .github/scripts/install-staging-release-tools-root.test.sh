#!/usr/bin/env bash
set -Eeuo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly INSTALLER="$SCRIPT_DIR/install-staging-release-tools-root.sh"

[[ -f "$INSTALLER" && ! -L "$INSTALLER" ]] || {
  echo "FAIL: restricted Staging release installer is missing or symbolic." >&2
  exit 1
}

bash -n "$INSTALLER"

for required in   'EXPECTED_CALLER="deploy"'   '[[ "$EUID" -eq 0 ]]'   'SUDO_USER' '[[ "$EUID" -eq 0 && "${SUDO_USER:-}" == "deploy" ]]' 'Defaults!/usr/local/sbin/persoona-staging-web-helper-update env_reset'   '/var/www/persoona-staging-releases/$expected_sha'   '/var/www/persoona-staging-releases'   'VISUDO_BIN="/usr/sbin/visudo"'   '-cf "$temporary_sudoers"'   'rev-parse HEAD'   'hash-object -- "$relative"'   'switch-staging-api-root.mjs'   'staging-release-context.mjs'   'switch-staging-web-root.py'   'nginx-staging-root.py'   '/usr/local/libexec/persoona-staging-release'   '/usr/local/sbin/persoona-staging-api-release-switch'   '/usr/local/sbin/persoona-staging-web-release-switch'   '/etc/sudoers.d/persoona-staging-release-switch'   'deploy ALL=(root) NOPASSWD:'   'nginx -T'   'Defaults!/usr/sbin/nginx env_reset'   'activate *'   'rollback *'   'persoona-staging-web-release-switch inspect *'   'STAGING_WEB_INSPECT_SUDOERS=PASS'   'WEB_HELPER_AND_INSPECT_SUDOERS'   'WEB_HELPER_AND_ONE_READ_ONLY_INSPECT_SUDOERS_RULE'   'STAGING_RELEASE_TOOLS_INSTALL=PASS' 'update-api-helper' 'update-web-helper' 'bootstrap-web-helper-updater' 'STAGING_RELEASE_TOOLS_BOOTSTRAP=PASS' 'STAGING_RELEASE_WEB_HELPER_UPDATE_WRAPPER' 'WEB_UPDATE_WRAPPER' 'persoona-staging-web-helper-update' 'deploy ALL=(root) NOPASSWD: $WEB_UPDATE_WRAPPER *' 'Defaults!$WEB_UPDATE_WRAPPER env_reset' 'STAGING_WEB_HELPER_UPDATE=FAILED' 'expected_blob' 'STAGING_RELEASE_TOOLS_UPDATE=PASS' 'update_label="API_HELPER_ONLY"' 'mutation_label="API_HELPER_FILE_ONLY"' 'target_helper="$INSTALL_ROOT/switch-staging-web-root.py"' 'update_label="WEB_HELPER_ONLY"' 'mutation_label="WEB_HELPER_FILE_ONLY"' 'write_web_helper_update_wrapper' 'installer_relative=".github/scripts/install-staging-release-tools-root.sh"' 'web.new.py' '"$PYTHON_BIN" -c' 'compile(pathlib.Path(sys.argv[1]).read_text' 'cmp -s "$source_helper" "$target_helper"' 'mv -- "$original_helper" "$target_helper"'; do
  grep -Fq -- "$required" "$INSTALLER" || {
    echo "FAIL: missing installer guard: $required" >&2
    exit 1
  }
done

# /var/www is shared with the deploy account; never require root ownership
# or recursively chown it. Only the dedicated system install directories are
# required to be root-owned.
grep -Fq 'for protected_directory in /usr/local/libexec /usr/local/sbin /etc/sudoers.d; do' "$INSTALLER"
grep -Fq 'shared deployment root must remain owned by the Staging deploy account' "$INSTALLER"
grep -Fq 'shared deployment root is writable by group or other users' "$INSTALLER"
if grep -Fq 'for protected_directory in /var/www /usr/local/libexec' "$INSTALLER"; then
  echo "FAIL: /var/www must not be required to be root-owned." >&2
  exit 1
fi

if grep -Eq 'systemctl[[:space:]]+(restart|reload|start|stop)|nginx[[:space:]]+(-s[[:space:]]+reload|-t)|prisma[[:space:]]+(migrate|db[[:space:]]+push)|pg_(dump|restore)|dropdb|createdb' "$INSTALLER"; then
  echo "FAIL: installation helper must not restart services, reload Nginx or touch databases." >&2
  exit 1
fi

if grep -Eq '(^|[[:space:]])(/var/www/persoona/|/etc/persoona/|persoona-api\.service)' "$INSTALLER"; then
  echo "FAIL: installer must not reference Production paths or service names." >&2
  exit 1
fi

echo "PASS: Staging release installer is root-only and exact-commit pinned; initial install and one-time Web-helper sudo bootstrap include only the exact read-only Web inspect command, with visudo validation and no service, Nginx reload or database mutation."
