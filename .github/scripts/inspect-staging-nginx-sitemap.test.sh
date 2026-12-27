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
        server_name persoona.ir;
        add_header Cache-Control "PRODUCTION_ONLY_SHOULD_NOT_APPEAR";
    }
}
NGINX_CONFIG
FAKE_NGINX
chmod +x "$TEMP_DIR/nginx"

output="$(NGINX_BIN="$TEMP_DIR/nginx" bash "$INSPECTOR")"
grep -Fq 'HTTP context:     add_header Cache-Control "public, max-age=900, stale-while-revalidate=3600";' <<<"$output"
grep -Fq 'Matched server block (staging-api.persoona.ir):' <<<"$output"
grep -Fq 'location /api/seo/' <<<"$output"
grep -Fq 'X-Persoona-Sitemap-Policy' <<<"$output"
if grep -Fq 'PRODUCTION_ONLY_SHOULD_NOT_APPEAR' <<<"$output" ||
   grep -Fq 'server_name persoona.ir;' <<<"$output" ||
   grep -Fq 'proxy_pass' <<<"$output"; then
  echo "FAIL: unrelated host, upstream target or unapproved config text was exposed."
  exit 1
fi

if STAGING_NGINX_SERVER_NAME=missing.example NGINX_BIN="$TEMP_DIR/nginx"   bash "$INSPECTOR" >"$TEMP_DIR/missing.out" 2>&1; then
  echo "FAIL: inspector accepted a configuration without the target host."
  exit 1
fi

grep -Fq 'no nginx server block declares server_name missing.example' "$TEMP_DIR/missing.out"
echo "PASS: Nginx diagnostic exposes only allowlisted directives for the target Staging host."
