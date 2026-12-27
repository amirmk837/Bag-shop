const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dist = path.resolve(process.env.PERSOONA_DIST_DIR || "dist");
const origin = process.env.PERSOONA_NGINX_TEST_ORIGIN || "http://127.0.0.1:8080";
const siteOrigin = new URL(
  process.env.PERSOONA_SITE_ORIGIN || process.env.VITE_SITE_ORIGIN || "https://persoona.ir",
).origin;

function firstDirectory(parent) {
  const full = path.join(dist, parent);
  const entry = fs.readdirSync(full, { withFileTypes: true })
    .find((item) => item.isDirectory());
  assert.ok(entry, "No prerendered directory found under " + parent);
  assert.ok(fs.existsSync(path.join(full, entry.name, "index.html")),
    "Missing generated index.html for " + parent + "/" + entry.name);
  return entry.name;
}

async function verify(route, segment) {
  const routePath = "/" + route + "/" + encodeURIComponent(segment);
  const response = await fetch(origin + routePath, { redirect: "follow" });
  assert.equal(response.status, 200, "Nginx did not serve " + routePath);
  const html = await response.text();
  assert.match(html, /data-persoona-seo="true"/,
    "Nginx returned the SPA shell instead of prerendered SEO HTML for " + routePath);
  assert.match(html, /<title>[^<]+<\/title>/,
    "Prerendered title missing for " + routePath);
  const canonical = html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i);
  assert.ok(canonical, "Canonical URL missing for " + routePath);
  assert.equal(canonical[1], siteOrigin + routePath,
    "Canonical URL does not match the configured site origin and route " + routePath);
  console.log("NGINX PASS " + routePath + " (final URL: " + response.url + ")");
}

async function main() {
  await verify("product", firstDirectory("product"));
  await verify("category", firstDirectory("category"));
  console.log("PASS Nginx serves prerendered product and category HTML");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
