import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/staging-preflight.yml"
);
const workflow = fs.readFileSync(workflowPath, "utf8");
const apiWorkflow = fs.readFileSync(path.resolve(process.cwd(), ".github/workflows/staging-activate-api.yml"), "utf8");
const webWorkflow = fs.readFileSync(path.resolve(process.cwd(), ".github/workflows/staging-activate-web.yml"), "utf8");

function step(name) {
  const marker = "      - name: " + name + "\n";
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, "Missing workflow step: " + name);
  const next = workflow.indexOf("\n      - name: ", start + marker.length);
  return workflow.slice(start, next === -1 ? workflow.length : next);
}

test("Staging preflight keeps strict Staging-only origin validation", () => {
  const origin = step("Validate target URLs and reject Production");
  assert.match(origin, /staging-preflight\.mjs/);
  assert.match(workflow, /https:\/\/staging\.persoona\.ir/);
  assert.match(workflow, /https:\/\/staging-api\.persoona\.ir/);
});

test("Staging preflight requires frontend HTTP 200 and HTML", () => {
  const frontend = step("Check frontend availability");
  assert.ok(frontend.includes("%{http_code}"));
  assert.match(frontend, /status.*200/);
  assert.match(frontend, /doctype html|<html/);
});

test("Staging preflight requires backend and products API HTTP 200 with valid JSON", () => {
  const backend = step("Check backend and products API");
  assert.match(backend, /Backend is working!/);
  assert.ok(backend.includes("/api/products"));
  assert.match(backend, /api_status.*200/);
  assert.ok(backend.includes("JSON.parse"));
});

test("release preflight deliberately excludes SEO, Sitemap, prerender and canonical requirements", () => {
  assert.doesNotMatch(workflow, /      - name: [^\n]*(sitemap|prerender|canonical)/i);
  assert.doesNotMatch(workflow, /\/api\/seo\/sitemap|X-Persoona-Sitemap-Policy|data-persoona-seo/i);
  assert.match(workflow, /SEO, Sitemap, prerender and canonical checks are intentionally excluded/);
  assert.match(workflow, /No payment requests were sent/);
  assert.match(workflow, /No deployment was performed/);
});


test("Staging preflight verifies the served Sandbox build flag and keeps live payments disabled", () => {
  const build = step("Verify Staging frontend payment build");
  assert.ok(build.includes("/persoona-staging-build.json"));
  assert.match(build, /paymentFlowReady: true/);
  assert.match(build, /serverLivePaymentsAllowed: false/);
  assert.match(build, /sourceCommit/);
});

test("Staging preflight requires at least one active bank-transfer destination without printing account data", () => {
  const bank = step("Check Staging payment availability");
  assert.ok(bank.includes("/api/bank-transfers/accounts"));
  assert.match(bank, /Array\.isArray\(response\.items\)/);
  assert.match(bank, /activeCount === 0/);
  assert.match(bank, /Active bank-transfer destination accounts/);
  assert.doesNotMatch(bank, /console\.log\([^\n]*(?:cardNumber|accountHolder|bankName)/i);
});


test("Staging preflight verifies the bank-transfer settings request used by checkout initialization", () => {
  const settings = step("Check bank-transfer settings endpoint");
  assert.ok(settings.includes("/api/bank-transfers/settings"));
  assert.match(settings, /response\?\.success !== true/);
  assert.match(settings, /reviewHoursText/);
});


test("Staging preflight compares the served build to the exact migrated immutable release", () => {
  const build = step("Verify Staging frontend payment build");
  assert.match(build, /EXPECTED_SOURCE_COMMIT: 366f33028a5ba4e466db238a30d831b2c7041774/);
  assert.doesNotMatch(build, /EXPECTED_SOURCE_COMMIT: \$\{\{\s*github\.sha/);
  assert.ok(workflow.includes("if: github.actor == github.repository_owner && github.ref == 'refs/heads/main'"));
  assert.ok(workflow.includes("workflow_dispatch:\n\npermissions:"));
});


test("Staging API activation is input-free and pinned to the migrated release and backup", () => {
  assert.match(apiWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(apiWorkflow, /inputs:/);
  assert.match(apiWorkflow, /if: github.actor == github.repository_owner && github.ref == 'refs\/heads\/main'/);
  assert.match(apiWorkflow, /uses: \.\/\.github\/workflows\/staging-release-operations\.yml/);
  assert.match(apiWorkflow, /operation: activate-api/);
  assert.match(apiWorkflow, /release_sha: 366f33028a5ba4e466db238a30d831b2c7041774/);
  assert.match(apiWorkflow, /confirmation: ACTIVATE-STAGING-API/);
  assert.match(apiWorkflow, /backup_directory: persoona-staging-backup-20261230T162122Z-366f33028a5b-b5c997/);
  assert.match(apiWorkflow, /STAGING_SSH_PRIVATE_KEY: \$\{\{ secrets\.STAGING_SSH_PRIVATE_KEY \}\}/);
});


test("Staging Web activation is input-free and pinned to the same migrated release and backup", () => {
  assert.match(webWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(webWorkflow, /inputs:/);
  assert.match(webWorkflow, /if: github.actor == github.repository_owner && github.ref == 'refs\/heads\/main'/);
  assert.match(webWorkflow, /uses: \.\/\.github\/workflows\/staging-release-operations\.yml/);
  assert.match(webWorkflow, /operation: activate-web/);
  assert.match(webWorkflow, /release_sha: 366f33028a5ba4e466db238a30d831b2c7041774/);
  assert.match(webWorkflow, /confirmation: ACTIVATE-STAGING-WEB/);
  assert.match(webWorkflow, /backup_directory: persoona-staging-backup-20261230T162122Z-366f33028a5b-b5c997/);
  assert.match(webWorkflow, /STAGING_SSH_PRIVATE_KEY: \$\{\{ secrets\.STAGING_SSH_PRIVATE_KEY \}\}/);
});
