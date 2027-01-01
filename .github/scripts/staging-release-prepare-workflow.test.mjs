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

test("release preparation remains manual-only, owner-only and main-dispatched", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule):/m);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /source_mode:/);
  assert.match(workflow, /candidate_sha:/);
  assert.match(workflow, /permissions:\s*\n\s+contents:\s+read\s+pull-requests:\s+read/);
  assert.match(workflow, /cancel-in-progress: false/);
});

test("main preparation keeps its original exact confirmation and cannot accept an override SHA", () => {
  const mainMode = workflow.slice(
    workflow.indexOf("            main)"),
    workflow.indexOf("            pr96-candidate)"),
  );
  assert.match(mainMode, /PREPARE-STAGING-RELEASE/);
  assert.match(mainMode, /-z "\$CANDIDATE_SHA"/);
  assert.match(mainMode, /source_sha="\$DEFAULT_SHA"/);
});

test("PR96 mode is pinned to the open Draft PR, exact branch, exact base and requested head SHA", () => {
  const candidateMode = workflow.slice(
    workflow.indexOf("            pr96-candidate)"),
    workflow.indexOf("            \*)"),
  );
  for (const required of [
    "PREPARE-PR96-STAGING-CANDIDATE",
    "CANDIDATE_SHA",
    "pulls/96",
    '.number == 96',
    '.state == "open"',
    ".draft == true",
    ".merged == false",
    '.head.ref == "production/checkout-modernization-657a7ad"',
    ".head.sha == $expected_sha",
    ".head.repo.full_name == $expected_repo",
    '.base.ref == "production/release-657a7ad"',
    '.base.sha == "657a7ad95faf0d0cdc26d3b336db054b0a0ab277"',
    ".base.repo.full_name == $expected_repo",
    "refs/pull/96/head:refs/remotes/origin/pull/96/head",
    '[[ "$fetched_sha" == "$CANDIDATE_SHA" ]]',
  ]) {
    assert.ok(candidateMode.includes(required), "Missing PR96 identity guard: " + required);
  }
  assert.match(workflow, /pull-requests:\s+read/);
  assert.match(workflow, /Authorization: Bearer \$GH_TOKEN/);
});

test("the validated source SHA is used for both bundle creation and remote release preparation", () => {
  assert.match(workflow, /echo "SOURCE_SHA=\$source_sha" >> "\$GITHUB_ENV"/);
  assert.match(workflow, /git bundle create "\$bundle" "\$bundle_ref"/);
  assert.match(workflow, /git update-ref "\$bundle_ref" "\$SOURCE_SHA"/);
  assert.match(workflow, /node "\$tmp\/prepare-staging-release\.mjs" "\$tmp" "\$source_sha"/);
  assert.match(workflow, /STAGING_RELEASE_SHA=\$SOURCE_SHA/);
  assert.doesNotMatch(workflow, /SOURCE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /git bundle verify "\$bundle"/);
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
  assert.match(context, /STAGING_RELEASES_ROOT = "\/var\/www\/persoona-staging-releases"/);
});

test("preparation never backs up, migrates, activates a pointer, restarts services or changes Nginx", () => {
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
