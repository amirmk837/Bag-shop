import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const workflow = fs.readFileSync(
  path.resolve(root, ".github/workflows/staging-release-prepare.yml"),
  "utf8",
);
const prepare = fs.readFileSync(
  path.resolve(root, ".github/scripts/prepare-staging-release.mjs"),
  "utf8",
);
const context = fs.readFileSync(
  path.resolve(root, ".github/scripts/staging-release-context.mjs"),
  "utf8",
);

test("release preparation is manual-only, owner-only and pinned to main", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /"\$RELEASE_CONFIRMATION" == "PREPARE-STAGING-RELEASE"/);
  assert.match(workflow, /permissions:\s*\n\s+contents:\s+read/);
  assert.match(workflow, /cancel-in-progress: false/);
});

test("workflow bundles and prepares the exact full Git SHA without checkout drift", () => {
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /SOURCE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /git bundle create "\$bundle" "\$bundle_ref"/);
  assert.match(workflow, /git bundle verify "\$bundle"/);
  assert.match(workflow, /prepare-staging-release\.mjs/);
  assert.match(workflow, /staging-release-context\.mjs/);
  assert.match(workflow, /node "\$tmp\/prepare-staging-release\.mjs" "\$tmp" "\$source_sha"/);
});

test("workflow uses only the pinned deploy identity, host key and dedicated temporary path", () => {
  assert.match(workflow, /"\$STAGING_SSH_USER" == "deploy"/);
  assert.match(workflow, /SHA256:uT8sYGwU2zk\/Fxy6Ej5jLfs5UwQ\+fvXUYcDuodMmRVc/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /ssh-keygen -F/);
  assert.doesNotMatch(workflow, /ssh-keyscan|StrictHostKeyChecking=no|accept-new/);
  assert.match(workflow, /mktemp -d \/tmp\/persoona-staging-release\.XXXXXX/);
  assert.match(workflow, /persoona-staging-release\\\.\[A-Za-z0-9\]\+/);
  assert.match(workflow, /\[\[ "\$\(id -un\)" == "deploy" \]\]/);
});

test("release build is Staging Sandbox-only and does not receive production credentials", () => {
  assert.match(workflow, /NODE_ENV=production/);
  assert.match(workflow, /STAGING_ENVIRONMENT=true/);
  assert.match(workflow, /PORT=5001/);
  assert.match(workflow, /ZARINPAL_SANDBOX=true/);
  assert.match(workflow, /ZARINPAL_LIVE_PAYMENTS_ALLOWED=false/);
  assert.doesNotMatch(workflow, /STAGING_DATABASE_(HOST|ROLE)|DATABASE_URL|ZARINPAL_MERCHANT|PAYMENT_SETTINGS_ENCRYPTION_KEY/);
  assert.match(prepare, /GENERATION_DATABASE_URL = "postgresql:\/\/release_codegen:non-secret@127\.0\.0\.1:5432\/persoona_staging"/);
  assert.match(prepare, /npm", \["ci", "--include=dev"/);
  assert.match(prepare, /build:staging/);
  assert.match(prepare, /paymentFlowReady: true/);
  assert.match(prepare, /serverLivePaymentsAllowed: false/);
  assert.match(prepare, /sealReleaseTree\(release\.releaseRoot\)/);
  assert.ok(workflow.includes('restorecon -v -- "$release_root"'));
  assert.ok(workflow.includes('restorecon -Rv -- "$release_root/front-end"'));
  assert.ok(workflow.includes("matchpathcon -V"));
  assert.ok(workflow.includes("httpd_sys_content_t"));
  assert.ok(workflow.includes("STAGING_RELEASE_SELINUX_CONTEXT=PASS"));
  assert.doesNotMatch(workflow, /setenforce|chcon|semanage fcontext/);
  assert.match(context, /STAGING_RELEASES_ROOT = "\/var\/www\/persoona-staging-releases"/);
});

test("workflow never backs up, migrates, activates a pointer, restarts services or changes Nginx", () => {
  assert.doesNotMatch(workflow, /\bsudo\b/i);
  assert.doesNotMatch(workflow, /prisma\s+migrate|prisma\s+db\s+push|migrate\s+reset/i);
  assert.doesNotMatch(workflow, /pg_dump|pg_restore|backup-staging-data|restore-test-staging-database/i);
  assert.doesNotMatch(workflow, /systemctl|nginx\s+-s\s+reload|nginx\s+-t/i);
  assert.doesNotMatch(workflow, /switch-staging-api-root|switch-staging-web-root|api-current|web-current/i);
  assert.match(workflow, /STAGING_RELEASE_ACTIVATION=NOT_PERFORMED/);
  assert.match(workflow, /Existing API, frontend, Nginx, database and Production were not changed/);
});

test("cleanup deletes only the validated temporary transfer directory", () => {
  assert.match(workflow, /Remove only the temporary transfer directory/);
  assert.match(workflow, /case '\$remote_tmp' in \/tmp\/persoona-staging-release\.\*\) rm -rf -- '\$remote_tmp'/);
  assert.doesNotMatch(workflow, /rm -rf -- \/var\/www|rm -rf -- "\/var\/www/);
  assert.match(workflow, /if: always\(\)/);
});
