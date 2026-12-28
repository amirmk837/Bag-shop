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
  function brace_delta(source, copy, opens, closes) {
    copy = source
    sub(/[[:space:]]*#.*/, "", copy)
    opens = gsub(/\{/, "", copy)
    closes = gsub(/\}/, "", copy)
    return opens - closes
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

  function name_match(name, suffix) {
    if (name == target) return 2

    if (name ~ /^\*\./) {
      suffix = substr(name, 2)
      if (length(target) > length(suffix) &&
          substr(target, length(target) - length(suffix) + 1) == suffix) return 1
    }

    # Nginx leading-dot shorthand matches the bare domain and its subdomains.
    if (name ~ /^\./) {
      suffix = name
      if (target == substr(name, 2) ||
          (length(target) > length(suffix) &&
           substr(target, length(target) - length(suffix) + 1) == suffix)) return 1
    }

    return 0
  }

  # nginx -T prints the main nginx.conf and included files as separate sections.
  # Scan server blocks across the complete dump, including after http { } closes.
  # Exact names take precedence; only the narrow leading-dot and *.domain
  # wildcard forms are evaluated. Regex names and unrelated hosts are never shown.
  function server_matches(block, count, lines, i, line, token_count, tokens, j, collecting, names, result, wildcard_found) {
    count = split(block, lines, "\n")
    collecting = 0
    names = ""
    wildcard_found = 0
    for (i = 1; i <= count; i++) {
      line = lines[i]
      sub(/[[:space:]]*#.*/, "", line)

      if (!collecting && line ~ /^[[:space:]]*server_name([[:space:]]+|$)/) {
        server_name_directives++
        sub(/^[[:space:]]*server_name([[:space:]]+|$)/, "", line)
        names = line
        collecting = 1
      } else if (collecting) {
        names = names " " line
      }

      if (collecting && line ~ /;/) {
        sub(/;.*/, "", names)
        token_count = split(names, tokens, /[[:space:]]+/)
        for (j = 1; j <= token_count; j++) {
          result = name_match(tokens[j])
          if (result == 2) return 2
          if (result == 1) wildcard_found = 1
        }
        collecting = 0
        names = ""
      }
    }
    return wildcard_found
  }

  function emit_server(block, match_type, source_file, count, lines, i, line) {
    count = split(block, lines, "\n")
    if (match_type == 2) {
      printf "Matched server block (%s; exact name match):\n", target
    } else {
      printf "Matched server block (%s; wildcard name match):\n", target
    }
    if (source_file ~ /^\/etc\/nginx\/[A-Za-z0-9._/-]+$/) {
      printf "Source config file: %s\n", source_file
    } else {
      printf "Source config file: <outside /etc/nginx withheld>\n"
    }
    for (i = 1; i <= count; i++) {
      line = lines[i]
      if (is_relevant(line)) {
        printf "  %s\n", line
      } else if (line ~ /^[[:space:]]*proxy_pass[[:space:]]/) {
        # Confirm the route exists without disclosing the upstream address.
        printf "  proxy_pass <upstream redacted>;\n"
      }
    }
  }

  {
    if ($0 ~ /^# configuration file \/etc\/nginx\//) {
      current_config_file = $0
      sub(/^# configuration file /, "", current_config_file)
      sub(/:$/, "", current_config_file)
    }

    cleaned = $0
    sub(/[[:space:]]*#.*/, "", cleaned)

    if (!in_server && !in_http &&
        cleaned ~ /^[[:space:]]*http[[:space:]]*\{/) {
      in_http = 1
      http_depth = brace_delta(cleaned)
      http_contexts++
      next
    }

    if (!in_server && in_http && http_depth == 1 && is_relevant($0)) {
      printf "HTTP context: %s\n", $0
    }

    if (!in_server && cleaned ~ /^[[:space:]]*server[[:space:]]*\{/) {
      in_server = 1
      server_depth = brace_delta(cleaned)
      server_block = $0 "\n"
      server_config_file = current_config_file
      server_blocks_scanned++
      next
    }

    if (in_server) {
      server_block = server_block $0 "\n"
      server_depth += brace_delta($0)
      if (server_depth <= 0) {
        match_type = server_matches(server_block)
        if (match_type > 0) {
          matched++
          emit_server(server_block, match_type, server_config_file)
        }
        in_server = 0
        server_depth = 0
        server_block = ""
      }
      next
    }

    if (in_http) {
      http_depth += brace_delta(cleaned)
      if (http_depth <= 0) in_http = 0
    }
  }

  END {
    printf "Parsed Nginx server blocks: %d; server_name directives: %d.\n", server_blocks_scanned, server_name_directives
    if (matched == 0) {
      printf "ERROR: none declares an exact or supported wildcard match for %s.\n", target
      exit 1
    }
    printf "Matched Staging server blocks: %d\n", matched
  }

' "$NGINX_DUMP"
echo "NOTE: directives shown are configuration text only; they do not prove which proxy process currently serves public traffic."
