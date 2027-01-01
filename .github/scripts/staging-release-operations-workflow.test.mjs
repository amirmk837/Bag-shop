import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/staging-release-operations.yml",
);
const backupRestoreWorkflow = fs.readFileSync(
  path.resolve(process.cwd(), ".github/workflows/staging-backup-restore.yml"),
  "utf8",
);

const workflow = fs.readFileSync(workflowPath, "utf8");
const helperInstaller = fs.readFileSync(
  path.resolve(process.cwd(), ".github/scripts/install-staging-release-tools-root.sh"),
  "utf8",
);
const migrationRunner = fs.readFileSync(
  path.resolve(process.cwd(), ".github/scripts/migrate-staging-candidate-database.mjs"),
  "utf8",
);
const webHelper = fs.readFileSync(
  path.resolve(process.cwd(), ".github/scripts/switch-staging-web-root.py"),
  "utf8",
);

test("Staging release operations are manual, owner-only, main-only and read-only from GitHub", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /permissions:\s*\n\s+contents:\s*read/);
  assert.doesNotMatch(workflow, /^\s*push\s*:/m);
  assert.doesNotMatch(workflow, /^\s*pull_request\s*:/m);
});

test("each operation has its own exact confirmation phrase and constrained inputs", () => {
  for (const [operation, confirmation] of [
    ["backup-restore", "PREPARE-STAGING-BACKUP-RESTORE"],
    ["migrate", "APPLY-STAGING-ADDITIVE-MIGRATIONS"],
    ["activate-api", "ACTIVATE-STAGING-API"],
    ["activate-web", "ACTIVATE-STAGING-WEB"],
    ["update-web-helper", "UPDATE-STAGING-WEB-HELPER"],
    ["rollback-api", "ROLLBACK-STAGING-API"],
    ["rollback-web", "ROLLBACK-STAGING-WEB"],
    ["inspect-web", "INSPECT-STAGING-WEB"],
  ]) {
    assert.ok(workflow.includes(operation), "Missing operation: " + operation);
    assert.ok(workflow.includes(confirmation), "Missing confirmation: " + confirmation);
  }
  assert.match(workflow, /release_sha/);
  assert.match(workflow, /backup_directory/);
  assert.match(workflow, /snapshot_id/);
  assert.match(workflow, /\^\[0-9a-f\]\{40\}\$/);
  assert.match(workflow, /persoona-staging-backup-/);
  assert.match(workflow, /rollback-api\|rollback-web/);
});

test("remote connection is pinned to the dedicated deploy identity and exact SSH host fingerprint", () => {
  assert.match(workflow, /STAGING_SSH_USER.*deploy/);
  assert.match(workflow, /SHA256:uT8sYGwU2zk\/Fxy6Ej5jLfs5UwQ\+fvXUYcDuodMmRVc/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /UserKnownHostsFile=/);
  assert.match(workflow, /ssh-keygen -F/);
  assert.doesNotMatch(workflow, /ssh-keyscan/);
  assert.doesNotMatch(workflow, /StrictHostKeyChecking=no|accept-new/);
  assert.match(workflow, /STAGING_EXPECTED_DATABASE_HOST/);
  assert.match(workflow, /STAGING_EXPECTED_DATABASE_ROLE/);
  assert.match(workflow, /chmod 600/);
  assert.doesNotMatch(workflow, /echo\s+["']?\$STAGING_DATABASE_(HOST|ROLE)/);
});

test("migration operation backs up first and validates exact 62-to-64 or 64-to-65 additive migration states", () => {
  const start = workflow.indexOf('STAGING_OPERATION=FRESH_BACKUP_RESTORE_AND_MIGRATION');
  const end = workflow.indexOf('activate-api|activate-web)', start);
  assert.ok(start >= 0 && end > start, "Fresh backup/migration operation block must exist.");
  const block = workflow.slice(start, end);
  const backup = block.indexOf("backup-staging-data.mjs");
  const verify = block.indexOf("verify-staging-backup.mjs");
  const restore = block.indexOf("restore-test-staging-database.mjs");
  const evidence = block.indexOf("verify-staging-restore-evidence.mjs");
  const migrate = block.indexOf("migrate-staging-candidate-database.mjs");
  const marker = block.indexOf("staging-migration-applied.json");
  assert.ok(backup >= 0 && verify > backup && restore > verify && evidence > restore && migrate > evidence && marker > migrate);
  assert.ok(block.includes("checksum-verified migration state is exactly 62, 64 or 65"));
  assert.ok(migrationRunner.includes("VERIFY_ALREADY_MIGRATED"));
  assert.ok(migrationRunner.includes("planStagingMigration("));
  assert.ok(migrationRunner.includes("APPLY_REFUNDED_ENUM_MIGRATION"));
  assert.ok(migrationRunner.includes("refundedStatusEnumValuePresent"));
  assert.ok(block.includes("20261229100000_add_checkout_payment_attempt"));
  assert.ok(block.includes("20261229130000_add_bank_transfer_checkout_after_review"));
  assert.ok(block.includes("20270101134500_add_refunded_checkout_attempt_status"));
  assert.ok(block.includes("migrationNames.length === 64"));
  assert.ok(block.includes("migrationNames.length === 65"));
  assert.ok(block.includes("appliedMigrationCount: migrationNames.length"));
  assert.ok(block.includes("STAGING_MIGRATION_EVIDENCE=RECORDED"));
  assert.doesNotMatch(block, /prisma\s+db\s+push|migrate\s+reset|DROP\s+DATABASE|DROP\s+TYPE/i);
});

test("Web helper update adds only the exact read-only inspect sudoers command and preserves all other Staging policy", () => {
  assert.ok(workflow.includes("update-web-helper:UPDATE-STAGING-WEB-HELPER"));
  assert.ok(workflow.includes("persoona-staging-web-helper-update"));
  assert.ok(workflow.includes('sudo -n /usr/local/sbin/persoona-staging-web-helper-update "$release_sha"'));
  assert.doesNotMatch(workflow, /sudo -n bash "\$helper_installer"/);
  assert.ok(helperInstaller.includes("WEB_HELPER_AND_INSPECT_SUDOERS"));
  assert.ok(helperInstaller.includes("WEB_HELPER_AND_ONE_READ_ONLY_INSPECT_SUDOERS_RULE"));
  assert.ok(helperInstaller.includes('inspect *'));
  assert.ok(helperInstaller.includes('"$VISUDO_BIN" -cf "$sudoers_tmp"'));
  assert.ok(helperInstaller.includes('STAGING_WEB_INSPECT_SUDOERS=PASS'));
  assert.doesNotMatch(workflow, /systemctl\s+restart|nginx\s+-s\s+reload/);
});

test("failed Web release snapshots can be inspected through a read-only root helper operation", () => {
  assert.ok(workflow.includes("inspect-web:INSPECT-STAGING-WEB"));
  assert.ok(workflow.includes("persoona-staging-web-release-switch inspect \"$snapshot_id\""));
  assert.ok(helperInstaller.includes("persoona-staging-web-release-switch inspect *"));
  assert.match(workflow, /inspect-web\)\s*\n\s*\[\[ "\$SNAPSHOT_ID" =~/);
  assert.match(webHelper, /def inspect_staging_web_release\(snapshot_id/);
  assert.match(webHelper, /STAGING_WEB_RELEASE_DIAGNOSTICS_BEGIN/);
  assert.match(webHelper, /verify_effective_nginx\(paths\["config"\]/);
  assert.match(webHelper, /servedFrontend/);
  const inspectionStart = webHelper.indexOf("def inspect_staging_web_release(");
  const inspectionEnd = webHelper.indexOf("def rollback_staging_web_release(", inspectionStart);
  const inspectionBody = webHelper.slice(inspectionStart, inspectionEnd);
  assert.ok(inspectionStart >= 0 && inspectionEnd > inspectionStart);
  assert.doesNotMatch(inspectionBody, /systemctl.*reload|atomic_symlink\(|atomic_write_config\(|\.unlink\(/s);
});

test("operational helper closure is copied from the pinned workflow checkout, not the Candidate release", () => {
  assert.ok(workflow.includes("uses: actions/checkout@v4"));
  assert.ok(workflow.includes("ref: ${{ github.sha }}"));
  assert.ok(workflow.includes("persist-credentials: false"));
  for (const helper of [
    "backup-staging-data.mjs",
    "verify-staging-backup.mjs",
    "restore-test-staging-database.mjs",
    "verify-staging-restore-evidence.mjs",
    "migrate-staging-candidate-database.mjs",
    "staging-release-context.mjs",
    "private-file-io.mjs",
    "inspect-staging-database.mjs",
    "verify-staging-migration-evidence.mjs",
  ]) {
    assert.ok(workflow.includes(helper), "Missing workflow-pinned Staging helper: " + helper);
  }
  assert.ok(workflow.includes('"$target:$remote_tmp/"'));
  assert.ok(workflow.includes('source_file=".github/scripts/$helper"'));
  assert.ok(workflow.includes('node "$tmp/backup-staging-data.mjs"'));
  assert.ok(workflow.includes('node "$tmp/migrate-staging-candidate-database.mjs"'));
  assert.ok(workflow.includes('node "$tmp/verify-staging-restore-evidence.mjs"'));
  assert.ok(workflow.includes('node "$tmp/verify-staging-migration-evidence.mjs"'));
  assert.equal(workflow.includes('$release_root/.github/scripts/'), false);
});

test("migration marker is verified with private no-follow I/O after migration and before API or Web activation", () => {
  const migrationStart = workflow.indexOf("STAGING_OPERATION=FRESH_BACKUP_RESTORE_AND_MIGRATION");
  const activationStart = workflow.indexOf("activate-api|activate-web)", migrationStart);
  assert.ok(migrationStart >= 0 && activationStart > migrationStart);
  const migrationBlock = workflow.slice(migrationStart, activationStart);
  const markerWrite = migrationBlock.indexOf("staging-migration-applied.json");
  const markerVerify = migrationBlock.indexOf('node "$tmp/verify-staging-migration-evidence.mjs"');
  assert.ok(markerWrite >= 0 && markerVerify > markerWrite);
  assert.ok(migrationBlock.includes("STAGING_MIGRATION_EVIDENCE=RECORDED"));

  const activationEnd = workflow.indexOf("            update-web-helper)", activationStart);
  assert.ok(activationEnd > activationStart);
  const activationBlock = workflow.slice(activationStart, activationEnd);
  const markerVerifyBeforeActivation = activationBlock.indexOf(
    'node "$tmp/verify-staging-migration-evidence.mjs"',
  );
  const apiSwitch = activationBlock.indexOf("persoona-staging-api-release-switch activate");
  const webSwitch = activationBlock.indexOf("persoona-staging-web-release-switch activate");
  assert.ok(markerVerifyBeforeActivation >= 0);
  assert.ok(apiSwitch > markerVerifyBeforeActivation);
  assert.ok(webSwitch > markerVerifyBeforeActivation);
  assert.equal(activationBlock.includes("node --input-type=module"), false);
  assert.ok(workflow.includes("verify-staging-migration-evidence.mjs"));
});

test("API and Web activation are separate exact Staging wrappers with independently recorded rollback snapshots", () => {
  assert.match(workflow, /persoona-staging-api-release-switch activate/);
  assert.match(workflow, /persoona-staging-web-release-switch activate/);
  assert.match(workflow, /persoona-staging-api-release-switch rollback/);
  assert.match(workflow, /persoona-staging-web-release-switch rollback/);
  assert.match(workflow, /STAGING_API_RELEASE_SNAPSHOT/);
  assert.match(workflow, /STAGING_WEB_RELEASE_SNAPSHOT/);
  assert.match(workflow, /STAGING_MIGRATION_EVIDENCE=PASS/);
  assert.match(workflow, /verify-staging-restore-evidence\.mjs/);
  assert.match(workflow, /no root-installed API switch wrapper is missing|root-installed API switch wrapper is missing/);
  assert.match(workflow, /root-installed Web switch wrapper is missing/);
});

test("backup and restore rehearsal always targets the exact commit dispatched from main", () => {
  assert.match(backupRestoreWorkflow, /^on:\n  workflow_dispatch:/m);
  assert.match(backupRestoreWorkflow, /release_sha:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(backupRestoreWorkflow, /uses: \.\/\.github\/workflows\/staging-release-operations\.yml/);
  assert.match(backupRestoreWorkflow, /confirmation: PREPARE-STAGING-BACKUP-RESTORE/);
  assert.doesNotMatch(backupRestoreWorkflow, /release_sha:\s*[0-9a-f]{40}/);
});

test("operation helpers and cleanup are restricted to Staging paths and never mutate Production", () => {
  assert.match(workflow, /\/var\/www\/persoona-staging-releases/);
  assert.match(workflow, /persoona-staging-api-release-switch/);
  assert.match(workflow, /persoona-staging-web-release-switch/);
  assert.match(workflow, /\/tmp\/persoona-staging-diagnostics/);
  assert.match(workflow, /rm -rf -- '\$REMOTE_TMP'/);
  assert.doesNotMatch(workflow, /\/var\/www\/persoona\//);
  assert.doesNotMatch(workflow, /persoona-api\.service|persoona_app/);
  assert.doesNotMatch(workflow, /nginx\s+-s\s+reload|systemctl\s+restart\s+persoona-api/i);
  assert.doesNotMatch(workflow, /prisma\s+db\s+push|migrate\s+reset|DROP\s+DATABASE/i);
  assert.doesNotMatch(workflow, /RUN-STAGING-CANDIDATE-(?:BACKEND|FRONTEND)-REFRESH|RUN-STAGING-CANDIDATE-MIGRATION/);
});


test("SSH temporary path validation uses a literal-dot-safe pattern and reports SSH setup failures", () => {
  assert.match(workflow, /persoona-staging-diagnostics\[\.\]/);
  assert.doesNotMatch(workflow, /persoona-staging-diagnostics\\\\\./);
  assert.match(workflow, /could not create the Staging operation directory over SSH/);
  assert.match(workflow, /remote_tmp_suffix=/);
});


test("remote shell payloads use real newline escapes for identity files and output parsing", () => {
  assert.match(workflow, /printf '%s\\n%s\\n'/);
  assert.match(workflow, /printf '%s\\n' "\$backup_output"/);
  assert.doesNotMatch(workflow, /\\\\[nr]/);
});


test("reusable Staging operations expose exact backup and snapshot outputs and serialize mutations", () => {
  assert.match(workflow, /workflow_call:[\s\S]*?outputs:/);
  assert.match(workflow, /value: \$\{\{ jobs\.operate\.outputs\.backup_directory \}\}/);
  assert.match(workflow, /value: \$\{\{ jobs\.operate\.outputs\.snapshot_id \}\}/);
  assert.match(workflow, /backup_directory: \$\{\{ steps\.remote_operation\.outputs\.backup_directory \}\}/);
  assert.match(workflow, /snapshot_id: \$\{\{ steps\.remote_operation\.outputs\.snapshot_id \}\}/);
  assert.match(workflow, /group: persoona-staging-release-operations/);
  assert.match(workflow, /cancel-in-progress: false/);
});
