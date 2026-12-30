import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const workflow = fs.readFileSync(
  path.resolve(root, ".github/workflows/staging-release-cutover.yml"),
  "utf8",
);
const operations = fs.readFileSync(
  path.resolve(root, ".github/workflows/staging-release-operations.yml"),
  "utf8",
);

test("full Staging cutover is manual, owner-only, main-only and explicitly confirmed", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /COMPLETE-STAGING-RELEASE/);
  assert.match(workflow, /\^\[0-9a-f\]\{40\}\$/);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /secrets: inherit/);
});

test("cutover installs the Web verifier after migration, then activates API before Web", () => {
  assert.match(workflow, /operation: migrate/);
  assert.match(workflow, /confirmation: APPLY-STAGING-ADDITIVE-MIGRATIONS/);
  assert.match(workflow, /operation: update-web-helper/);
  assert.match(workflow, /confirmation: UPDATE-STAGING-WEB-HELPER/);
  assert.match(workflow, /operation: activate-api/);
  assert.match(workflow, /confirmation: ACTIVATE-STAGING-API/);
  assert.match(workflow, /operation: activate-web/);
  assert.match(workflow, /confirmation: ACTIVATE-STAGING-WEB/);
  assert.match(workflow, /needs: validate/);
  assert.match(workflow, /needs: \[validate, migrate\]/);
  assert.match(workflow, /needs: \[validate, migrate, update_web_helper\]/);
  assert.match(workflow, /needs: \[validate, migrate, update_web_helper, activate_api\]/);
  assert.ok(
    workflow.indexOf("  migrate:") < workflow.indexOf("  update_web_helper:") &&
    workflow.indexOf("  update_web_helper:") < workflow.indexOf("  activate_api:") &&
    workflow.indexOf("  activate_api:") < workflow.indexOf("  activate_web:"),
  );
});

test("exact release SHA and the fresh backup are passed through reusable operation outputs", () => {
  assert.match(workflow, /release_sha: \$\{\{ needs\.validate\.outputs\.release_sha \}\}/);
  assert.match(workflow, /backup_directory: \$\{\{ needs\.migrate\.outputs\.backup_directory \}\}/);
  assert.match(workflow, /snapshot_id: \$\{\{ needs\.activate_api\.outputs\.snapshot_id \}\}/);
  assert.match(operations, /value: \$\{\{ jobs\.operate\.outputs\.backup_directory \}\}/);
  assert.match(operations, /value: \$\{\{ jobs\.operate\.outputs\.snapshot_id \}\}/);
  assert.match(operations, /backup_directory: \$\{\{ steps\.remote_operation\.outputs\.backup_directory \}\}/);
  assert.match(operations, /snapshot_id: \$\{\{ steps\.remote_operation\.outputs\.snapshot_id \}\}/);
});

test("Web failure triggers an exact API rollback using its own activation snapshot", () => {
  assert.match(workflow, /rollback_api_after_web_failure:/);
  assert.match(workflow, /failure\(\) && needs\.activate_api\.result == 'success' && needs\.activate_web\.result != 'success'/);
  assert.match(workflow, /operation: rollback-api/);
  assert.match(workflow, /confirmation: ROLLBACK-STAGING-API/);
  assert.match(workflow, /snapshot_id: \$\{\{ needs\.activate_api\.outputs\.snapshot_id \}\}/);
});

test("success is reported only after all Staging operations pass and snapshots are retained", () => {
  assert.match(workflow, /needs: \[migrate, update_web_helper, activate_api, activate_web\]/);
  assert.match(workflow, /needs\.migrate\.result == 'success' && needs\.update_web_helper\.result == 'success' && needs\.activate_api\.result == 'success' && needs\.activate_web\.result == 'success'/);
  assert.match(workflow, /STAGING_FULL_RELEASE=PASS/);
  assert.match(workflow, /STAGING_MIGRATION_BACKUP=/);
  assert.match(workflow, /STAGING_API_SNAPSHOT=/);
  assert.match(workflow, /STAGING_WEB_SNAPSHOT=/);
});

test("complete cutover has no Production target, destructive migration or live payment operation", () => {
  assert.match(workflow, /Production and live payments are out of scope/);
  assert.match(workflow, /STAGING_PRODUCTION_MUTATION=NONE/);
  assert.doesNotMatch(workflow, /\/var\/www\/persoona\//);
  assert.doesNotMatch(workflow, /prisma\s+db\s+push|migrate\s+reset|DROP\s+DATABASE|DROP\s+TYPE/i);
  assert.doesNotMatch(workflow, /ZARINPAL_SANDBOX=false|ZARINPAL_LIVE_PAYMENTS_ALLOWED=true/);
});
