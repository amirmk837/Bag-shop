#!/usr/bin/env bash
set -Eeuo pipefail

NGINX_BIN="${NGINX_BIN:-nginx}"
TARGET_SERVER_NAME="${STAGING_NGINX_SERVER_NAME:-staging-api.persoona.ir}"

if ! command -v "$NGINX_BIN" >/dev/null 2>&1; then
  echo "ERROR: nginx executable is unavailable to the current user."
  exit 2
fi

echo "Inspecting only HTTP-level and matching Staging API cache/header directives."
echo "Target server_name: $TARGET_SERVER_NAME"
echo "Raw nginx configuration is never printed."

set +e
"$NGINX_BIN" -T 2>&1 | awk -v target="$TARGET_SERVER_NAME" '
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

  function server_matches(block, count, lines, i, line, token_count, tokens, j) {
    count = split(block, lines, "\n")
    for (i = 1; i <= count; i++) {
      line = lines[i]
      sub(/[[:space:]]*#.*/, "", line)
      if (line ~ /^[[:space:]]*server_name[[:space:]]/) {
        sub(/^[[:space:]]*server_name[[:space:]]+/, "", line)
        sub(/;.*/, "", line)
        token_count = split(line, tokens, /[[:space:]]+/)
        for (j = 1; j <= token_count; j++) {
          if (tokens[j] == target) return 1
        }
      }
    }
    return 0
  }

  function emit_server(block, count, lines, i, line) {
    count = split(block, lines, "\n")
    printf "Matched server block (%s):\n", target
    for (i = 1; i <= count; i++) {
      line = lines[i]
      if (is_relevant(line)) printf "  %s\n", line
    }
  }

  /^[[:space:]]*http[[:space:]]*\{/ && !in_http {
    in_http = 1
    http_depth = brace_delta($0)
    next
  }

  in_http {
    if (!in_server && http_depth == 1 && is_relevant($0)) {
      printf "HTTP context: %s\n", $0
    }

    if (!in_server && http_depth == 1 &&
        $0 ~ /^[[:space:]]*server[[:space:]]*\{/) {
      in_server = 1
      server_depth = brace_delta($0)
      server_block = $0 "\n"
      http_depth += server_depth
      next
    }

    if (in_server) {
      server_block = server_block $0 "\n"
      delta = brace_delta($0)
      server_depth += delta
      http_depth += delta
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

    http_depth += brace_delta($0)
    if (http_depth <= 0) in_http = 0
  }

  END {
    if (matched == 0) {
      printf "ERROR: no nginx server block declares server_name %s.\n", target
      exit 1
    }
    printf "Matched Staging server blocks: %d\n", matched
  }
'
pipeline_status=("${PIPESTATUS[@]}")
set -e

if (( pipeline_status[0] != 0 )); then
  echo "ERROR: nginx -T failed. Raw parser output was withheld."
  exit 1
fi
if (( pipeline_status[1] != 0 )); then
  exit 1
fi

echo "NOTE: directives shown are configuration text only; they do not prove which proxy process currently serves public traffic."
