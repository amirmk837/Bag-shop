#!/usr/bin/env bash
set -Eeuo pipefail

NGINX_BIN="${NGINX_BIN:-nginx}"
TARGET_SERVER_NAME="${STAGING_NGINX_SERVER_NAME:-staging-api.persoona.ir}"

if ! NGINX_BIN_PATH="$(command -v "$NGINX_BIN")"; then
  echo "ERROR: nginx executable is unavailable to the current user."
  exit 2
fi
NGINX_BIN="$NGINX_BIN_PATH"

echo "Inspecting only matching Staging server cache/header directives."
echo "Target server_name: $TARGET_SERVER_NAME"
echo "Raw nginx configuration is never printed."

NGINX_TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/persoona-nginx-inspect.XXXXXX")"
trap 'rm -rf -- "$NGINX_TEMP_DIR"' EXIT
NGINX_DUMP="$NGINX_TEMP_DIR/nginx.conf.dump"
NGINX_ERROR="$NGINX_TEMP_DIR/nginx.error"

# nginx -T may need elevated read access to TLS and included configuration files.
# Try only the read-only dump command through non-interactive sudo, then fall
# back to the current user's permissions. No configuration is reloaded or changed.
if command -v sudo >/dev/null 2>&1 &&
   sudo -n "$NGINX_BIN" -T > "$NGINX_DUMP" 2> "$NGINX_ERROR"; then
  inspection_mode="passwordless sudo"
elif "$NGINX_BIN" -T > "$NGINX_DUMP" 2> "$NGINX_ERROR"; then
  inspection_mode="current-user permissions"
else
  echo "ERROR: nginx -T failed with both non-interactive sudo and current-user permissions."
  if grep -Eqi 'permission denied|a password is required|not allowed to execute|must have a tty' "$NGINX_ERROR"; then
    echo "NOTE: the current user cannot read the effective Nginx configuration; passwordless sudo is unavailable or not authorized."
  else
    echo "NOTE: Nginx reported a configuration or startup error; raw diagnostics were withheld."
  fi
  exit 1
fi

echo "Nginx inspection mode: $inspection_mode."
awk -v target="$TARGET_SERVER_NAME" '
  function brace_delta(source, i, c, quote, escaped, delta) {
    quote = ""
    escaped = 0
    delta = 0
    for (i = 1; i <= length(source); i++) {
      c = substr(source, i, 1)
      if (quote != "") {
        if (escaped) escaped = 0
        else if (c == "\\") escaped = 1
        else if (c == quote) quote = ""
        continue
      }
      if (c == "\"" || c == sprintf("%c", 39)) {
        quote = c
        continue
      }
      if (c == "#") break
      if (c == "{") delta++
      else if (c == "}") delta--
    }
    return delta
  }

  function is_relevant(line) {
    return line ~ /^[[:space:]]*(listen|server_name|location|root|alias|try_files|index)[[:space:]]/ ||
      line ~ /^[[:space:]]*add_header[[:space:]]+(Cache-Control|Expires|X-Persoona-Sitemap-Policy)([[:space:]]|$)/ ||
      line ~ /^[[:space:]]*(proxy_hide_header|fastcgi_hide_header)[[:space:]]+(Cache-Control|X-Persoona-Sitemap-Policy)([[:space:]]|$)/ ||
      line ~ /^[[:space:]]*expires[[:space:]]/ ||
      line ~ /^[[:space:]]*(proxy_cache|proxy_cache_valid|proxy_cache_bypass|proxy_no_cache|proxy_ignore_headers)[[:space:]]/ ||
      (line ~ /^[[:space:]]*(more_set_headers|more_clear_headers)[[:space:]]/ &&
       line ~ /[Cc]ache-[Cc]ontrol|X-Persoona-Sitemap-Policy/)
  }

  function name_matches(name, suffix) {
    if (name == target) {
      match_type = "exact"
      return 1
    }
    if (substr(name, 1, 2) == "*.") {
      suffix = substr(name, 2)
      if (length(target) > length(suffix) &&
          substr(target, length(target) - length(suffix) + 1) == suffix) {
        match_type = "wildcard"
        return 1
      }
    }
    if (substr(name, 1, 1) == ".") {
      suffix = name
      if (target == substr(suffix, 2) ||
          (length(target) > length(suffix) &&
           substr(target, length(target) - length(suffix) + 1) == suffix)) {
        match_type = "wildcard"
        return 1
      }
    }
    return 0
  }

  function server_matches(block, count, lines, i, line, reading, value, token_count, tokens, j) {
    count = split(block, lines, "\n")
    reading = 0
    value = ""
    for (i = 1; i <= count; i++) {
      line = lines[i]
      sub(/[[:space:]]*#.*/, "", line)
      if (!reading && line ~ /^[[:space:]]*server_name[[:space:]]+/) {
        server_name_directives_seen++
        sub(/^[[:space:]]*server_name[[:space:]]+/, "", line)
        value = line
        reading = 1
      } else if (reading) {
        value = value " " line
      }
      if (reading && index(value, ";")) {
        sub(/;.*/, "", value)
        token_count = split(value, tokens, /[[:space:]]+/)
        for (j = 1; j <= token_count; j++) {
          if (tokens[j] != "" && name_matches(tokens[j])) return 1
        }
        reading = 0
        value = ""
      }
    }
    return 0
  }

  function emit_server(block, count, lines, i, line) {
    count = split(block, lines, "\n")
    printf "Matched server block (%s; %s name match):\n", target, match_type
    for (i = 1; i <= count; i++) {
      line = lines[i]
      if (is_relevant(line)) printf "  %s\n", line
    }
  }

  # Scan server blocks directly instead of assuming they are at one exact
  # indentation/depth within a single http block. nginx -T flattens includes.
  /^[[:space:]]*server[[:space:]]*\{/ && !in_server {
    in_server = 1
    server_blocks_seen++
    server_depth = brace_delta($0)
    server_block = $0 "\n"
    next
  }

  /^[[:space:]]*server[[:space:]]*$/ && !in_server {
    pending_server = 1
    pending_server_line = $0 "\n"
    next
  }

  pending_server && /^[[:space:]]*\{/ && !in_server {
    in_server = 1
    pending_server = 0
    server_blocks_seen++
    server_depth = brace_delta($0)
    server_block = pending_server_line $0 "\n"
    pending_server_line = ""
    next
  }

  pending_server {
    pending_server = 0
    pending_server_line = ""
  }

  in_server {
    server_block = server_block $0 "\n"
    server_depth += brace_delta($0)
    if (server_depth <= 0) {
      if (server_matches(server_block)) {
        matched++
        emit_server(server_block)
      }
      in_server = 0
      server_depth = 0
      server_block = ""
    }
    next
  }

  END {
    if (server_blocks_seen == 0) {
      print "ERROR: no Nginx server blocks could be parsed from nginx -T output."
      exit 1
    }
    if (matched == 0) {
      printf "ERROR: parsed %d Nginx server blocks and %d server_name directives; none declares an exact or supported wildcard match for %s.\n", server_blocks_seen, server_name_directives_seen, target
      exit 1
    }
    printf "Parsed Nginx server blocks: %d; server_name directives: %d; matching Staging blocks: %d\n", server_blocks_seen, server_name_directives_seen, matched
  }
' "$NGINX_DUMP"
echo "NOTE: directives shown are configuration text only; they do not prove which proxy process currently serves public traffic."
