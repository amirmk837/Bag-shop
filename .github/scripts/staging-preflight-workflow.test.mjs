import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/staging-preflight.yml"
);
const workflow = fs.readFileSync(workflowPath, "utf8");

function step(name) {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `Missing workflow step: ${name}`);
  const next = workflow.indexOf("\n      - name: ", start + marker.length);
  return workflow.slice(start, next === -1 ? workflow.length : next);
}

test("sitemap preflight preserves the cache-busted XML for later independent checks", () => {
  const sitemap = step("Validate Staging sitemap");
  assert.match(sitemap, /id: sitemap/);
  assert.match(sitemap, /staging-sitemap\.xml/);
  assert.match(sitemap, /--output "\$sitemap"/);
  assert.match(sitemap, /policy_failures=.*GITHUB_OUTPUT/);
});

test("missing Staging policy headers are recorded without skipping prerender diagnostics", () => {
  const sitemap = step("Validate Staging sitemap");
  assert.match(sitemap, /Cache-Control: no-store/);
  assert.match(sitemap, /X-Persoona-Sitemap-Policy: staging-no-store-v1/);
  assert.match(sitemap, /policy_failures=\$\(\(policy_failures \+ 1\)\)/);
  assert.doesNotMatch(sitemap, /Sitemap response header diagnostics found[\s\S]*?exit 1/);
});

test("prerender validation runs from the captured sitemap rather than refetching it", () => {
  const prerender = step("Validate prerendered product and category pages");
  assert.match(prerender, /id: prerender/);
  assert.match(prerender, /staging-sitemap\.xml/);
  assert.match(prerender, /data-persoona-seo="true"/);
  assert.match(prerender, /canonical mismatch/);
  assert.doesNotMatch(prerender, /curl\s/);
});

test("the canonical link parser uses a word-boundary regex", () => {
  const prerender = step("Validate prerendered product and category pages");
  assert.match(prerender, /html\.match\(\/<link\\b\[\^\>\]\*\>\/gi\)/);
});

test("Sitemap policy is still a hard failure after prerender diagnostics", () => {
  const enforce = step("Enforce Staging sitemap cache policy");
  assert.match(enforce, /if: always\(\) && steps\.sitemap\.outputs\.policy_failures == 'true'/);
  assert.match(enforce, /exit 1/);
});

test("the independent sitemap and prerender validations preserve their required order", () => {
  const sitemapIndex = workflow.indexOf("      - name: Validate Staging sitemap");
  const prerenderIndex = workflow.indexOf("      - name: Validate prerendered product and category pages");
  const enforceIndex = workflow.indexOf("      - name: Enforce Staging sitemap cache policy");
  assert.ok(sitemapIndex >= 0 && prerenderIndex > sitemapIndex && enforceIndex > prerenderIndex);
});
