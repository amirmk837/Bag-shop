#!/usr/bin/env bash
set -Eeuo pipefail

section() {
  printf '\n=== %s ===\n' "$1"
}

section "Staging operational capability audit (read-only)"
LOGIN_USER="$(id -un 2>/dev/null || printf unknown)"
LOGIN_UID="$(id -u 2>/dev/null || printf unknown)"
printf 'SSH execution identity: %s\n' "$LOGIN_USER"
printf 'SSH execution UID: %s\n' "$LOGIN_UID"
if [[ "$LOGIN_UID" == "0" ]]; then
  echo "SSH identity is already root: yes"
else
  echo "SSH identity is already root: no"
fi

for binary in sudo systemctl nginx pg_dump pg_restore tar rsync readlink findmnt; do
  if command -v "$binary" >/dev/null 2>&1; then
    printf 'TOOL %-12s available\n' "$binary"
  else
    printf 'TOOL %-12s missing\n' "$binary"
  fi
done

section "Unprivileged isolated PostgreSQL restore capability (read-only)"
pg_bindir=""
if command -v pg_config >/dev/null 2>&1; then
  pg_bindir="$(pg_config --bindir 2>/dev/null || true)"
fi
if [[ -n "$pg_bindir" ]]; then
  printf 'POSTGRESQL_BINDIR: %s\n' "$pg_bindir"
else
  echo "POSTGRESQL_BINDIR: pg_config unavailable"
fi

for binary in initdb pg_ctl postgres createdb pg_isready psql; do
  location="$(command -v "$binary" 2>/dev/null || true)"
  if [[ -z "$location" && -n "$pg_bindir" && -x "$pg_bindir/$binary" ]]; then
    location="$pg_bindir/$binary"
  fi
  if [[ -n "$location" ]]; then
    printf 'LOCAL_RESTORE_TOOL %-10s available\n' "$binary"
    if [[ "$binary" == "initdb" || "$binary" == "postgres" ]]; then
      "$location" --version 2>/dev/null | sed 's/^/LOCAL_RESTORE_VERSION: /' || true
    fi
  else
    printf 'LOCAL_RESTORE_TOOL %-10s missing\n' "$binary"
  fi
done

sudo_output=""
sudo_query_ok=false
if command -v sudo >/dev/null 2>&1; then
  if sudo_output="$(sudo -n -l 2>&1)"; then
    sudo_query_ok=true
    echo "SUDO_RULE_QUERY: PASS (non-interactive rule listing succeeded)"
  else
    echo "SUDO_RULE_QUERY: BLOCKED (no non-interactive rule listing; output withheld)"
  fi
else
  echo "SUDO_RULE_QUERY: BLOCKED (sudo binary unavailable)"
fi

rule_present() {
  local pattern="$1"
  [[ "$sudo_query_ok" == "true" ]] || return 1
  printf '%s\n' "$sudo_output" | grep -Eq -- "$pattern"
}

if [[ "$sudo_query_ok" == "true" ]]; then
  if rule_present 'NOPASSWD:[[:space:]]+ALL([[:space:],]|$)'; then
    echo "SUDO_PASSWORDLESS_ALL_RULE: yes (review before granting operational automation)"
  else
    echo "SUDO_PASSWORDLESS_ALL_RULE: no matching unrestricted rule detected"
  fi

  if rule_present 'NOPASSWD:.*systemctl[[:space:]]+restart[[:space:]]+persoona-staging-api(\.service)?([[:space:],]|$)'; then
    echo "STAGING_API_RESTART_RULE: listed"
  else
    echo "STAGING_API_RESTART_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*nginx[[:space:]]+-T([[:space:],]|$)'; then
    echo "NGINX_CONFIG_DUMP_RULE: listed"
  else
    echo "NGINX_CONFIG_DUMP_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*nginx[[:space:]]+-t([[:space:],]|$)'; then
    echo "NGINX_TEST_RULE: listed"
  else
    echo "NGINX_TEST_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*(nginx[[:space:]]+-s[[:space:]]+reload|systemctl[[:space:]]+reload[[:space:]]+nginx)([[:space:],]|$)'; then
    echo "NGINX_RELOAD_RULE: listed"
  else
    echo "NGINX_RELOAD_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*pg_dump([[:space:],]|$)'; then
    echo "DATABASE_BACKUP_RULE: listed"
  else
    echo "DATABASE_BACKUP_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*pg_restore([[:space:],]|$)'; then
    echo "DATABASE_RESTORE_RULE: listed"
  else
    echo "DATABASE_RESTORE_RULE: not detected"
  fi
  if rule_present 'NOPASSWD:.*(tar|rsync|cp|mv|ln|mkdir)([[:space:],]|$)'; then
    echo "FILESYSTEM_OPERATION_RULE: listed (exact allowed paths still require review)"
  else
    echo "FILESYSTEM_OPERATION_RULE: not detected"
  fi
fi
unset sudo_output

section "Backup and Staging directory metadata (no writes)"
for path in /var/www /var/www/persoona-staging-releases /var/backups /var/backups/persoona-staging /var/www/persoona-staging /var/www/persoona-staging-candidate; do
  if [[ -e "$path" ]]; then
    stat -Lc 'PATH %n OWNER %U GROUP %G MODE %a TYPE %F' -- "$path" 2>/dev/null || \
      printf 'PATH %s metadata unavailable\n' "$path"
    if [[ -d "$path" && -w "$path" && -x "$path" ]]; then
      printf 'PATH_WRITE_ACCESS %s yes-for-SSH-identity\n' "$path"
    else
      printf 'PATH_WRITE_ACCESS %s no-for-SSH-identity-or-not-directory\n' "$path"
    fi
    df -Pk -- "$path" 2>/dev/null | awk 'NR == 2 {printf "FILESYSTEM %s SIZE_KB %s USED_KB %s AVAILABLE_KB %s USE_PERCENT %s\n", $6, $2, $3, $4, $5}'
  else
    printf 'PATH %s missing\n' "$path"
    parent="$(dirname -- "$path")"
    if [[ -d "$parent" && -w "$parent" && -x "$parent" ]]; then
      printf 'PATH_PARENT_WRITE_ACCESS %s yes-for-SSH-identity\n' "$parent"
    else
      printf 'PATH_PARENT_WRITE_ACCESS %s no-for-SSH-identity\n' "$parent"
    fi
  fi
done

echo "NOTE: This audit does not execute sudo commands, create backups, write files, restart services, reload Nginx, or alter the database."
