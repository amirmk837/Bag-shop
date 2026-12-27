import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const workflow = fs.readFileSync(".github/workflows/staging-protected-data-backup.yml", "utf8");

test("Staging backup workflow is branch-, owner-, and exact-marker-gated", () => {
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /refs\/heads\/feature\/persoona-completion-pass/);
  assert.match(workflow, /ops\(staging\): create protected data backups \[RUN-STAGING-DATA-BACKUP\]/);
  assert.match(workflow, /Skip non-backup commits/);
  assert.match(workflow, /if: github\.event\.head_commit\.message ==/);
  assert.match(workflow, /if: github\.event\.head_commit\.message !=/);
});

test("Staging backup workflow pins SSH host and runs only the Staging backup helper", () => {
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /UserKnownHostsFile=/);
  assert.match(workflow, /ssh-keygen -F/);
  assert.match(workflow, /SHA256:uT8sYGwU2zk\/Fxy6Ej5jLfs5UwQ\+fvXUYcDuodMmRVc/);
  assert.match(workflow, /backup-staging-data\.mjs/);
  assert.match(workflow, /STAGING_DATABASE_HOST/);
  assert.match(workflow, /STAGING_DATABASE_ROLE/);
  assert.match(workflow, /\/tmp\/persoona-staging-backup-run\./);
  assert.doesNotMatch(workflow, /if: github\.event\.head_commit\.message == .*\n\s*if: github\.actor/);
  assert.doesNotMatch(workflow, /StrictHostKeyChecking=no|ssh-keyscan|systemctl\s+(?:restart|reload|stop|start)/i);
  assert.doesNotMatch(workflow, /prisma\s+migrate|prisma\s+db\s+push|dropdb|createdb|nginx\s+-s\s+reload/i);
  assert.doesNotMatch(workflow, /upload-artifact|download-artifact/);
});
