#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
INSPECTOR="$SCRIPT_DIR/inspect-staging-nginx-sitemap.sh"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

cat > "$TEMP_DIR/nginx" <<'FAKE_NGINX'
#!/usr/bin/env bash
set -euo pipefail
[[ "${1:-}" == "-T" ]] || exit 2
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

api_output="$(NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR")"
grep -Fq 'HTTP context:     add_header Cache-Control "public, max-age=900, stale-while-revalidate=3600";' <<<"$api_output"
grep -Fq 'Matched server block (staging-api.persoona.ir):' <<<"$api_output"
grep -Fq 'location /api/seo/' <<<"$api_output"
grep -Fq 'X-Persoona-Sitemap-Policy' <<<"$api_output"
if grep -Fq 'PRODUCTION_ONLY_SHOULD_NOT_APPEAR' <<<"$api_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$api_output" ||
   grep -Fq 'proxy_pass' <<<"$api_output"; then
  echo "FAIL: unrelated host, upstream target or unapproved config text was exposed."
  exit 1
fi

frontend_output="$(STAGING_NGINX_SERVER_NAME=staging.persoona.ir NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR")"
grep -Fq 'Matched server block (staging.persoona.ir):' <<<"$frontend_output"
grep -Fq 'root /var/www/persoona-staging/front-end/dist;' <<<"$frontend_output"
grep -Fq 'alias /var/www/persoona-staging/back-end/public/uploads/;' <<<"$frontend_output"
grep -Fq 'try_files $uri /index.html;' <<<"$frontend_output"
if grep -Fq 'PRODUCTION_FRONTEND_ROOT' <<<"$frontend_output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$frontend_output"; then
  echo "FAIL: Production frontend configuration was exposed."
  exit 1
fi
if STAGING_NGINX_SERVER_NAME=missing.example NGINX_BIN="$TEMP_DIR/nginx"   bash "$INSPECTOR" >"$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted a configuration without the target host."
  exit 1
fi

grep -Fq 'no nginx server block declares server_name missing.example' "$TEMP_DIR/missing.out"
echo "PASS: Nginx diagnostic exposes only allowlisted directives for the target Staging host."
