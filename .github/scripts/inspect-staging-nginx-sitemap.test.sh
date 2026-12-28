#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-nginx-sitemap.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

mkdir -p "$TEMP_DIR/bin"
cat > "$TEMP_DIR/bin/sudo" <<'FAKE_SUDO'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-n" ]] || exit 90
shift
if [[ "${FAKE_SUDO_MODE:-allow}" == "deny" ]]; then
  echo "sudo: a password is required" >&2
  exit 1
fi
export FAKE_NGINX_EXECUTION_CONTEXT=passwordless-sudo
exec "$@"
FAKE_SUDO
chmod +x "$TEMP_DIR/bin/sudo"

cat > "$TEMP_DIR/nginx" <<'FAKE_NGINX'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-T" ]] || exit 2
if [[ -n "${FAKE_NGINX_CALL_LOG:-}" ]]; then
  printf '%s\n' "${FAKE_NGINX_EXECUTION_CONTEXT:-current-user}" >> "$FAKE_NGINX_CALL_LOG"
fi
cat <<'NGINX_CONFIG'
# configuration file /etc/nginx/nginx.conf:
http {
    add_header Cache-Control "public, max-age=900, stale-while-revalidate=3600";

    server {
        listen 443 ssl;
        server_name staging-api.persoona.ir;

        location /api/seo/ {
            proxy_pass http://127.0.0.1:5001;
            add_header X-Persoona-Sitemap-Policy "staging-no-store-v1";
            proxy_hide_header Cache-Control;
        }
    }

    server {
        listen 443 ssl;
        server_name staging.persoona.ir;
        root /var/www/persoona-staging/front-end/dist;
        index index.html;
        location /uploads/ {
            alias /var/www/persoona-staging/back-end/public/uploads/;
        }
        location / {
            try_files $uri /index.html;
        }
    }

    server {
        listen 443 ssl;
        server_name persoona.ir;
        root PRODUCTION_FRONTEND_ROOT;
        add_header Cache-Control "PRODUCTION_ONLY_SHOULD_NOT_APPEAR";
    }
}
NGINX_CONFIG
FAKE_NGINX
chmod +x "$TEMP_DIR/nginx"

: > "$TEMP_DIR/nginx-call.log"
api_output="$(PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=allow FAKE_NGINX_CALL_LOG="$TEMP_DIR/nginx-call.log" NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR")"
grep -Fq 'Nginx inspection mode: passwordless sudo.' <<<"$api_output"
grep -Fxq 'passwordless-sudo' "$TEMP_DIR/nginx-call.log"
grep -Fq 'Matched server block (staging-api.persoona.ir; exact name match):' <<<"$api_output"
grep -Fq 'Source config file: /etc/nginx/nginx.conf' <<<"$api_output"
grep -Fq 'location /api/seo/' <<<"$api_output"
grep -Fq 'X-Persoona-Sitemap-Policy' <<<"$api_output"
grep -Fq 'Parsed Nginx server blocks: 3;' <<<"$api_output"
grep -Fq 'proxy_pass <upstream redacted>;' <<<"$api_output"
grep -Fxq '  proxy_pass <upstream redacted>;' <<<"$api_output"
grep -Fxq 'HTTP context:     add_header Cache-Control "public, max-age=900, stale-while-revalidate=3600";' <<<"$api_output"
if grep -Fq 'PRODUCTION_ONLY_SHOULD_NOT_APPEAR' <<<"$api_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$api_output" ||
   grep -Fq 'http://127.0.0.1:5001' <<<"$api_output"; then
  echo "FAIL: unrelated host or raw upstream target was exposed."
  exit 1
fi

# Model nginx -T output where included files are emitted after the main
# nginx.conf has closed its http block.
cat > "$TEMP_DIR/nginx-split" <<'FAKE_NGINX_SPLIT'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-T" ]] || exit 2
cat <<'SPLIT_NGINX_CONFIG'
# configuration file /etc/nginx/nginx.conf:
http {
    add_header Cache-Control "public, max-age=900, stale-while-revalidate=3600";
    include /etc/nginx/conf.d/*.conf;
}
# configuration file /etc/nginx/conf.d/staging-api.conf:
server {
    listen 443 ssl;
    server_name
        staging-api.persoona.ir;
    location /api/seo/ {
        add_header X-Persoona-Sitemap-Policy "staging-no-store-v1";
    }
}
# configuration file /etc/nginx/conf.d/staging-frontend.conf:
server {
    listen 443 ssl;
    server_name staging.persoona.ir;
    root /var/www/persoona-staging/front-end/dist;
    location /uploads/ {
        alias /var/www/persoona-staging/back-end/public/uploads/;
    }
}
# configuration file /etc/nginx/conf.d/production.conf:
server {
    listen 443 ssl;
    server_name persoona.ir;
    root PRODUCTION_FRONTEND_ROOT;
    add_header Cache-Control "PRODUCTION_ONLY_SHOULD_NOT_APPEAR";
}
SPLIT_NGINX_CONFIG
FAKE_NGINX_SPLIT
chmod +x "$TEMP_DIR/nginx-split"

split_api_output="$(PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=allow NGINX_BIN="$TEMP_DIR/nginx-split" bash "$INSPECTOR")"
grep -Fq 'Matched server block (staging-api.persoona.ir; exact name match):' <<<"$split_api_output"
grep -Fq 'Source config file: /etc/nginx/conf.d/staging-api.conf' <<<"$split_api_output"
grep -Fq 'Parsed Nginx server blocks: 3;' <<<"$split_api_output"
if grep -Fq 'PRODUCTION_ONLY_SHOULD_NOT_APPEAR' <<<"$split_api_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$split_api_output" ||
   grep -Fq 'PRODUCTION_FRONTEND_ROOT' <<<"$split_api_output"; then
  echo "FAIL: split-file API inspection exposed Production configuration."
  exit 1
fi

split_frontend_output="$(PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=allow STAGING_NGINX_SERVER_NAME=staging.persoona.ir NGINX_BIN="$TEMP_DIR/nginx-split" bash "$INSPECTOR")"
grep -Fq 'Matched server block (staging.persoona.ir; exact name match):' <<<"$split_frontend_output"
grep -Fq 'Source config file: /etc/nginx/conf.d/staging-frontend.conf' <<<"$split_frontend_output"
grep -Fq 'root /var/www/persoona-staging/front-end/dist;' <<<"$split_frontend_output"
grep -Fq 'alias /var/www/persoona-staging/back-end/public/uploads/;' <<<"$split_frontend_output"
if grep -Fq 'PRODUCTION_FRONTEND_ROOT' <<<"$split_frontend_output" ||
   grep -Fq 'production.conf' <<<"$split_frontend_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$split_frontend_output"; then
  echo "FAIL: split-file frontend inspection exposed Production configuration."
  exit 1
fi

: > "$TEMP_DIR/nginx-call.log"
frontend_output="$(PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=deny FAKE_NGINX_CALL_LOG="$TEMP_DIR/nginx-call.log" STAGING_NGINX_SERVER_NAME=staging.persoona.ir NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR")"
grep -Fq 'Nginx inspection mode: current-user permissions.' <<<"$frontend_output"
grep -Fxq 'current-user' "$TEMP_DIR/nginx-call.log"
grep -Fq 'Matched server block (staging.persoona.ir; exact name match):' <<<"$frontend_output"
grep -Fq 'root /var/www/persoona-staging/front-end/dist;' <<<"$frontend_output"
grep -Fq 'alias /var/www/persoona-staging/back-end/public/uploads/;' <<<"$frontend_output"
grep -Fq 'try_files $uri /index.html;' <<<"$frontend_output"
if grep -Fq 'PRODUCTION_FRONTEND_ROOT' <<<"$frontend_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$frontend_output"; then
  echo "FAIL: Production frontend configuration was exposed."
  exit 1
fi

cat > "$TEMP_DIR/nginx-wildcard" <<'FAKE_NGINX_WILDCARD'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-T" ]] || exit 2
cat <<'NGINX_CONFIG'
http {
    server {
        listen 443 ssl;
        server_name
            .persoona.ir;
        root /var/www/persoona-staging/front-end/dist;
    }
}
NGINX_CONFIG
FAKE_NGINX_WILDCARD
chmod +x "$TEMP_DIR/nginx-wildcard"
wildcard_output="$(PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=allow STAGING_NGINX_SERVER_NAME=staging.persoona.ir NGINX_BIN="$TEMP_DIR/nginx-wildcard" bash "$INSPECTOR")"
grep -Fq 'Matched server block (staging.persoona.ir; wildcard name match):' <<<"$wildcard_output"
grep -Fq 'root /var/www/persoona-staging/front-end/dist;' <<<"$wildcard_output"

if PATH="$TEMP_DIR/bin:$PATH" FAKE_SUDO_MODE=allow STAGING_NGINX_SERVER_NAME=missing.example NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR" >"$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted a configuration without the target host."
  exit 1
fi
grep -Fq 'none declares an exact or supported wildcard match for missing.example' "$TEMP_DIR/missing.out"

echo "PASS: Nginx diagnostic safely identifies exact and wildcard Staging server blocks."
