import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/staging-runtime-diagnostics.yml"
);
const workflow = fs.readFileSync(workflowPath, "utf8");
const runtimeInspectorPath = path.resolve(
  process.cwd(),
  ".github/scripts/inspect-staging-runtime.sh"
);
const runtimeInspector = fs.readFileSync(runtimeInspectorPath, "utf8");
const mappingInspectorPath = path.resolve(
  process.cwd(),
  ".github/scripts/inspect-staging-upload-mapping.sh"
);
const mappingInspector = fs.readFileSync(mappingInspectorPath, "utf8");
const databaseInspectorPath = path.resolve(
  process.cwd(),
  ".github/scripts/inspect-staging-database.mjs"
);
const databaseInspector = fs.readFileSync(databaseInspectorPath, "utf8");

test("Staging diagnostics is restricted to the repository owner on main or the approved Candidate branch", () => {
  assert.ok(workflow.includes("feature/persoona-completion-pass"));
  assert.ok(workflow.includes("      - main"));
  assert.ok(workflow.includes("github.actor == github.repository_owner"));
  assert.ok(workflow.includes("refs/heads/feature/persoona-completion-pass"));
  assert.ok(workflow.includes("refs/heads/main"));
  assert.equal(workflow.includes("pull_request:"), false);
});

test("runtime diagnostics allow only the known generated Staging env file", () => {
  assert.match(runtimeInspector, /status --porcelain --untracked-files=all/);
  assert.ok(runtimeInspector.includes("?? front-end/.env.staging"));
  assert.ok(runtimeInspector.includes('-f "$APP_DIR_REAL/front-end/.env.staging"'));
  assert.ok(runtimeInspector.includes('! -L "$APP_DIR_REAL/front-end/.env.staging"'));
  assert.match(runtimeInspector, /Working tree: DIRTY/);
  assert.ok(runtimeInspector.includes("check-staging-candidate-mapped-worktree.sh"));

  assert.match(runtimeInspector, /failures=\$\(\(failures \+ 1\)\)/);
});

test("remote diagnostics pins deployed application source and runtime build inputs to the exact triggering commit", () => {
  for (const sourcePath of [
    "back-end/src",
    "back-end/prisma",
    "back-end/public",
    "back-end/server.js",
    "back-end/package.json",
    "back-end/package-lock.json",
    "back-end/prisma.config.ts",
    "front-end/src",
    "front-end/public",
    "front-end/index.html",
    "front-end/vite.config.js",
    "front-end/package.json",
    "front-end/package-lock.json"
  ]) {
    assert.ok(workflow.includes(`$GITHUB_SHA:${sourcePath}`), `Missing expected source fingerprint: ${sourcePath}`);
  }
  for (const name of [
    "BACKEND_SRC_TREE_SHA",
    "BACKEND_PRISMA_TREE_SHA",
    "BACKEND_PUBLIC_TREE_SHA",
    "BACKEND_SERVER_BLOB_SHA",
    "BACKEND_PACKAGE_BLOB_SHA",
    "BACKEND_LOCK_BLOB_SHA",
    "BACKEND_PRISMA_CONFIG_BLOB_SHA",
    "FRONTEND_SRC_TREE_SHA",
    "FRONTEND_PUBLIC_TREE_SHA",
    "FRONTEND_INDEX_BLOB_SHA",
    "FRONTEND_VITE_CONFIG_BLOB_SHA",
    "FRONTEND_PACKAGE_BLOB_SHA",
    "FRONTEND_LOCK_BLOB_SHA"
  ]) {
    assert.ok(workflow.includes(`GITHUB_EXPECT_${name}=`), `Missing remote fingerprint: ${name}`);
    assert.ok(workflow.includes(`STAGING_EXPECT_${name}=`), `Missing helper fingerprint: ${name}`);
    assert.ok(runtimeInspector.includes(`STAGING_EXPECT_${name}`), `Helper does not verify: ${name}`);
  }
  assert.match(runtimeInspector, /Active Staging source matches exact GitHub/);
  assert.match(runtimeInspector, /Active Staging source differs from exact GitHub/);
  assert.match(runtimeInspector, /ACTIVE_SOURCE_KIND="IMMUTABLE_RELEASE"/);
  assert.match(runtimeInspector, /Working tree: immutable Release source/);
  assert.match(runtimeInspector, /active API process CWD, immutable Release directory name, and Git HEAD SHA agree/);
  assert.match(runtimeInspector, /active API immutable Release directory SHA differs from its Git HEAD/);
  assert.match(runtimeInspector, /hash-object -- "\$APP_DIR_REAL\/\$rel_path"/);
  assert.match(runtimeInspector, /refusing partial verification/);
  assert.doesNotMatch(workflow, /GITHUB_SHA:front-end["' ]/);
});

test("runtime diagnostics reports active Live checkout identity without exposing local paths or contents", () => {
  assert.match(runtimeInspector, /LIVE_ROOT="\$\{STAGING_LIVE_ROOT:-\/var\/www\/persoona-staging\}"/);
  assert.match(runtimeInspector, /git -C "\$LIVE_ROOT_REAL" rev-parse HEAD/);
  assert.match(runtimeInspector, /git -C "\$LIVE_ROOT_REAL" status --porcelain=v1 --untracked-files=all/);
  assert.match(runtimeInspector, /names and contents withheld/);
  assert.match(runtimeInspector, /Process cwd is inside the configured Live Staging root/);
  assert.match(runtimeInspector, /printf '%s\\n' "\$live_status" \| awk/);
});

test("runtime diagnostics reports effective systemd overrides and the API/Web fixed-slot topology without changing either service", () => {
  assert.match(runtimeInspector, /--property=DropInPaths/);
  assert.match(runtimeInspector, /--property=WorkingDirectory/);
  assert.match(runtimeInspector, /--property=User/);
  assert.match(runtimeInspector, /Unit drop-in:/);
  assert.match(runtimeInspector, /API serving slot:/);
  assert.match(runtimeInspector, /API serving immutable release SHA:/);
  assert.match(runtimeInspector, /Web serving slot:/);
  assert.match(runtimeInspector, /Serving topology: API=%s; WEB=%s/);
  assert.match(runtimeInspector, /fixed-slot refresh\/migration markers must remain blocked/);
  assert.doesNotMatch(runtimeInspector, /^\s*systemctl\s+(?:restart|reload|start|stop|daemon-reload)\b/im);
  assert.doesNotMatch(runtimeInspector, /^\s*nginx\s+-s\s+reload\b/im);
});

test("runtime diagnostics transfers the strict checker for the expected Candidate uploads mapping", () => {
  assert.ok(workflow.includes("check-staging-candidate-mapped-worktree.sh"));
  assert.ok(runtimeInspector.includes("check-staging-candidate-mapped-worktree.sh"));
});

test("runtime diagnostics invokes the persistent upload mapping inspector", () => {
  assert.ok(runtimeInspector.includes("inspect-staging-upload-mapping.sh"));
  assert.ok(runtimeInspector.includes("STAGING_LIVE_UPLOAD_ROOT="));
  assert.ok(runtimeInspector.includes("STAGING_CANDIDATE_UPLOAD_ROOT="));
  assert.ok(runtimeInspector.includes("STAGING_SERVICE_USER="));
});

test("runtime diagnostics validates the payment encryption key without revealing it", () => {
  assert.match(runtimeInspector, /check_payment_encryption_key/);
  assert.match(runtimeInspector, /PAYMENT_SETTINGS_ENCRYPTION_KEY/);
  assert.match(runtimeInspector, /valid 32-byte Base64 key/);
  assert.match(runtimeInspector, /secret value redacted/);
  assert.match(runtimeInspector, /value redacted/);
});

test("database diagnostics reports only sanitized Staging Sandbox setting flags", () => {
  assert.match(databaseInspector, /summarizePaymentSandboxSettings/);
  assert.match(databaseInspector, /public\."PaymentSettings"/);
  assert.match(databaseInspector, /encrypted_merchant_present/);
  assert.match(databaseInspector, /callback_matches/);
  assert.match(databaseInspector, /Merchant ID contents were not selected or printed/);
  assert.doesNotMatch(databaseInspector, /SELECT[^\n]*merchantId["'\s,]/i);
});

test("runtime diagnostics invokes the fail-closed read-only database inspector with independent identity pins", () => {
  assert.ok(runtimeInspector.includes("inspect-staging-database.mjs"));
  assert.match(runtimeInspector, /STAGING_APP_DIR="\$DATABASE_APP_DIR" STAGING_API_SERVICE="\$SERVICE" node/);
  assert.match(runtimeInspector, /active API release source/);
  assert.match(runtimeInspector, /immutable active Release/);
  assert.match(runtimeInspector, /DATABASE_RELEASE_SHA/);
  assert.match(runtimeInspector, /Candidate migrations were not compared with the live database/);
  assert.ok(workflow.includes("inspect-staging-database.mjs"));
  assert.ok(workflow.includes("STAGING_DATABASE_HOST: ${{ secrets.STAGING_DATABASE_HOST }}"));
  assert.ok(workflow.includes("STAGING_DATABASE_ROLE: ${{ secrets.STAGING_DATABASE_ROLE }}"));
  const sshCheckStart = workflow.indexOf("name: Check one-time SSH configuration");
  const databaseStepStart = workflow.indexOf("name: Run read-only diagnostics on Staging");
  assert.ok(sshCheckStart >= 0 && databaseStepStart > sshCheckStart);
  const sshConfigurationStep = workflow.slice(sshCheckStart, databaseStepStart);
  assert.equal(sshConfigurationStep.includes("STAGING_DATABASE_HOST: ${{ secrets.STAGING_DATABASE_HOST }}"), false);
  assert.equal(sshConfigurationStep.includes("STAGING_DATABASE_ROLE: ${{ secrets.STAGING_DATABASE_ROLE }}"), false);
  assert.match(sshConfigurationStep, /Database identity pins are validated by the protected read-only database inspector/);
  assert.doesNotMatch(sshConfigurationStep, /database_identity_missing|Missing independent identity pins|DATABASE IDENTITY STATUS: BLOCKED/);
  assert.ok(workflow.includes('chmod 600 "$tmp/staging-database-identity"'));
  assert.equal(workflow.includes('echo "$STAGING_DATABASE_HOST"'), false);
  assert.equal(workflow.includes('echo "$STAGING_DATABASE_ROLE"'), false);
  assert.ok(workflow.includes("database_identity_file="));
  assert.ok(workflow.includes('chmod 600 "$database_identity_file"'));
  assert.ok(workflow.includes("staging-database-identity"));
  assert.ok(workflow.includes("STAGING_EXPECTED_DATABASE_HOST="));
  assert.ok(workflow.includes("STAGING_EXPECTED_DATABASE_ROLE="));
  assert.match(databaseInspector, /EXPECTED_STAGING_DATABASE = "persoona_staging"/);
  assert.match(databaseInspector, /KNOWN_PRODUCTION_ROLE = "persoona_app"/);
  assert.match(databaseInspector, /independent Staging database host and role identity pins are not configured/);
  assert.match(databaseInspector, /DATABASE_URL host does not match the independently pinned Staging database host/);
  assert.match(databaseInspector, /DATABASE_URL role does not match the independently pinned non-Production Staging role/);
  assert.match(databaseInspector, /no connection was attempted/);
  assert.match(databaseInspector, /BEGIN TRANSACTION READ ONLY/);
  assert.match(databaseInspector, /ROLLBACK/);
  assert.match(databaseInspector, /transaction_read_only/);
  assert.match(databaseInspector, /identity.role_name !== target.connectionRoleName/);
  assert.match(databaseInspector, /checksumMismatchNames/);
  assert.match(databaseInspector, /pendingNames/);
  assert.match(databaseInspector, /connection details and secret values are withheld/);
  assert.doesNotMatch(databaseInspector, /\\b(?:INSERT\\s+INTO|UPDATE\\s+\\w+\\s+SET|DELETE\\s+FROM|TRUNCATE|DROP\\s+TABLE|ALTER\\s+TABLE|CREATE\\s+TABLE|GRANT\\s+|REVOKE\\s+)/i);
});

test("upload mapping inspection is read-only and verifies underlying directory identity", () => {
  assert.match(mappingInspector, /readlink -f/);
  assert.match(mappingInspector, /stat -Lc '%d:%i'/);
  assert.match(mappingInspector, /SAME UNDERLYING DIRECTORY/);
  assert.match(mappingInspector, /SEPARATE DIRECTORIES/);
  assert.match(mappingInspector, /STAGING_SERVICE_USER/);
  assert.match(mappingInspector, /-r/);
  assert.match(mappingInspector, /-w/);
  assert.match(mappingInspector, /-x/);
  assert.match(mappingInspector, /findmnt -n -o OPTIONS --target/);
  assert.match(mappingInspector, /READ-ONLY/);
  assert.match(mappingInspector, /READ-WRITE/);
  assert.doesNotMatch(mappingInspector, /(^|\\s)(mkdir|rmdir|rm|mv|cp|ln|touch|install)\\s/m);
});

test("workflow has read-only GitHub permissions and pinned SSH host verification", () => {
  assert.match(workflow, /permissions:\s*\n\s+contents:\s*read/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /UserKnownHostsFile=/);
  assert.match(workflow, /ssh-keygen -F/);
  assert.doesNotMatch(workflow, /ssh-keyscan/);
  assert.doesNotMatch(workflow, /StrictHostKeyChecking=no/);
  assert.doesNotMatch(workflow, /accept-new/);
});

test("workflow passes independent database pins only through the protected temporary directory", () => {
  const runtimeStep = workflow.split("      - name: Run read-only diagnostics on Staging")[1] || "";
  assert.match(runtimeStep, /STAGING_DATABASE_HOST: \$\{\{ secrets\.STAGING_DATABASE_HOST \}\}/);
  assert.match(runtimeStep, /STAGING_DATABASE_ROLE: \$\{\{ secrets\.STAGING_DATABASE_ROLE \}\}/);
  assert.match(runtimeStep, /database_identity_file=/);
  assert.match(runtimeStep, /chmod 600 .*database_identity_file/);
  assert.match(runtimeStep, /scp[\s\S]*database_identity_file[\s\S]*staging-database-identity/);
  assert.match(runtimeStep, /mapfile -t database_identity/);
  assert.match(runtimeStep, /export STAGING_EXPECTED_DATABASE_HOST=/);
  assert.match(runtimeStep, /export STAGING_EXPECTED_DATABASE_ROLE=/);
  assert.doesNotMatch(runtimeStep, /ssh[^\n]*STAGING_DATABASE_HOST=/);
  assert.doesNotMatch(runtimeStep, /echo[^\n]*STAGING_DATABASE_(HOST|ROLE)/);
});

test("workflow handles missing one-time SSH secrets without exposing their values", () => {
  for (const secret of [
    "STAGING_SSH_HOST",
    "STAGING_SSH_USER",
    "STAGING_SSH_PRIVATE_KEY",
    "STAGING_SSH_KNOWN_HOSTS"
  ]) {
    assert.match(workflow, new RegExp(secret));
  }
  assert.match(workflow, /configured=false/);
  assert.match(workflow, /configured=true/);
  assert.match(workflow, /set \+x/);
});

test("inspectors and exact-marker guarded Staging helpers are transferred", () => {
  for (const helper of [
    "inspect-staging-runtime.sh",
    "inspect-staging-nginx-sitemap.sh",
    "inspect-staging-data.sh",
    "inspect-staging-upload-mapping.sh",
    "inspect-staging-database.mjs",
    "verify-staging-backup.mjs",
    "restore-test-staging-database.mjs",
    "prepare-staging-candidate-uploads-link.mjs",
    "check-staging-candidate-mapped-worktree.sh",
    "refresh-staging-candidate-frontend.sh",
    "refresh-staging-candidate-backend.sh",
    "backup-staging-data.mjs",
    "private-file-io.mjs"
  ]) {
    assert.ok(workflow.includes(helper), `Missing helper: ${helper}`);
  }
  assert.match(workflow, /STAGING_APP_DIR=\/var\/www\/persoona-staging-candidate/);
  assert.match(workflow, /STAGING_API_SERVICE=persoona-staging-api/);
  assert.match(workflow, /STAGING_EXPECT_PROCESS_CWD_INSIDE=false/);
  assert.match(workflow, /STAGING_LIVE_ROOT=\/var\/www\/persoona-staging/);
  assert.match(workflow, /STAGING_CANDIDATE_ROOT=\/var\/www\/persoona-staging-candidate/);
  assert.match(workflow, /STAGING_BACKUP_TRIGGER: \$\{\{ github\.event\.head_commit\.message \}\}/);
  assert.match(workflow, /STAGING_CANDIDATE_REFRESH_TRIGGER: \$\{\{ github\.event\.head_commit\.message \}\}/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-FRONTEND-REFRESH/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-BACKEND-REFRESH/);
  assert.match(workflow, /STAGING_CANDIDATE_BACKEND_REFRESH_TRIGGER:/);
  assert.match(workflow, /git bundle create/);
  assert.match(workflow, /fetch-depth:\s*350/);
  assert.ok(workflow.includes("refresh-staging-candidate-backend.sh"));
  assert.match(workflow, /expected_frontend_vite_config_blob_sha/);
  assert.doesNotMatch(workflow, /expected_frontend_vite_config_sha/);
  assert.match(workflow, /refresh-staging-candidate-frontend\.sh/);
  assert.ok(
    workflow.indexOf("RUN-STAGING-CANDIDATE-FRONTEND-REFRESH") <
    workflow.indexOf("<<'REMOTE_DIAGNOSTICS'"),
    "Candidate frontend refresh must happen before the exact-head runtime diagnostics."
  );
  assert.match(workflow, /ops\(staging\): create protected data backups \[RUN-STAGING-DATA-BACKUP\]/);
  assert.match(workflow, /if \[\[ "\$remote_status" -eq 0 &&/);
  assert.match(workflow, /node "\$tmp\/backup-staging-data\.mjs"/);
  assert.match(workflow, /node "\$tmp\/verify-staging-backup\.mjs"/);
  assert.match(workflow, /RUN-STAGING-DB-RESTORE-REHEARSAL/);
  assert.match(workflow, /node "\$tmp\/restore-test-staging-database\.mjs"/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-UPLOAD-LINK/);
  assert.match(workflow, /node "\$tmp\/prepare-staging-candidate-uploads-link\.mjs"/);


  assert.ok(workflow.includes(`"bash -s -- '$remote_tmp' 'c700625f4f9eb380d8e45220654ca9921540b726'" <<'REMOTE_BACKUP' 2>&1 | tee -a "$report"`));
  assert.match(workflow, /Candidate checkout differs from the independently verified Staging release/);
  assert.match(workflow, /STAGING_BACKUP_SOURCE_SHA="\$source_sha"/);
  assert.doesNotMatch(workflow, /2>&1 \| tee -a "\$report" <<'REMOTE_BACKUP'/);
  assert.match(workflow, /No exact backup marker or read-only diagnostics did not pass; no backup was executed/);
});

test("Staging migration marker expands SSH options and captures the remote exit status", () => {
  const migrationStep = workflow.split(
    'if [[ "$STAGING_MIGRATION_TRIGGER" == "ops(staging): apply Candidate Staging migrations [RUN-STAGING-CANDIDATE-MIGRATION]" ]]; then'
  )[1]?.split(
    'if [[ "$STAGING_CANDIDATE_REFRESH_TRIGGER"'
  )[0] || "";

  assert.ok(migrationStep.length > 0, "Expected the guarded Staging migration block.");
  assert.ok(
    migrationStep.includes('scp -P "$STAGING_SSH_PORT" "${ssh_options[@]}"'),
    "The local scp command must expand the SSH option array."
  );
  assert.ok(
    migrationStep.includes('ssh -p "$STAGING_SSH_PORT" "${ssh_options[@]}" "$target"'),
    "The local ssh command must expand the SSH option array."
  );
  assert.ok(
    migrationStep.includes('[[ "${#identities[@]}" -eq 2'),
    "The quoted remote script must expand the identity array length."
  );
  assert.ok(
    migrationStep.includes('export STAGING_EXPECTED_DATABASE_HOST="${identities[0]}"') &&
    migrationStep.includes('export STAGING_EXPECTED_DATABASE_ROLE="${identities[1]}"'),
    "The quoted remote script must expand both pinned database identities."
  );
  assert.ok(
    migrationStep.includes('migration_status=${PIPESTATUS[0]}'),
    "The workflow must capture the SSH pipeline exit status."
  );
  assert.equal(migrationStep.includes('\\${'), false, "Shell variables must not be escaped as literal text.");
});

test("legacy Staging operation markers are blocked before any remote mutation can be attempted", () => {
  const block = 'BLOCKED: legacy fixed-slot Staging operation marker retired.';
  const gate = workflow.indexOf(block);
  const firstRemoteCopy = workflow.indexOf('scp -P "$STAGING_SSH_PORT"');
  const firstRemoteConnect = workflow.indexOf('ssh -p "$STAGING_SSH_PORT"');
  assert.notEqual(gate, -1, "The legacy marker retirement gate must exist.");
  assert.ok(gate < firstRemoteCopy, "The retirement gate must run before any remote file transfer.");
  assert.ok(gate < firstRemoteConnect, "The retirement gate must run before any remote SSH command.");
  for (const oldMarker of [
    "RUN-STAGING-CANDIDATE-BACKEND-REFRESH",
    "RUN-STAGING-CANDIDATE-FRONTEND-REFRESH",
    "RUN-STAGING-CANDIDATE-MIGRATION",
    "RUN-STAGING-DATA-BACKUP",
    "RUN-STAGING-DB-RESTORE-REHEARSAL",
    "RUN-STAGING-CANDIDATE-UPLOAD-LINK"
  ]) {
    assert.ok(workflow.includes(oldMarker), "The retired marker must be explicitly identified: " + oldMarker);
  }
  assert.ok(workflow.includes("staging-release-context.mjs"), "Release context guards must be transferred for reviewed release operations.");
  assert.ok(workflow.includes('export PERSOONA_STAGING_RELEASE_ROOT="/var/www/persoona-staging-releases/$expected_commit"'));
  assert.ok(workflow.includes('export PERSOONA_STAGING_RELEASE_SHA="$expected_commit"'));
});

test("remote temporary cleanup is restricted to its generated diagnostic directory", () => {
  assert.match(workflow, /mktemp -d \/tmp\/persoona-staging-diagnostics\.XXXXXX/);
  assert.match(workflow, /case "\$remote_tmp" in[\s\S]*?\/tmp\/persoona-staging-diagnostics\.\*\)/);
  assert.match(workflow, /rm -rf -- '\$remote_tmp'/);
  assert.doesNotMatch(workflow, /rm -rf -- \/var\/www/);
});

test("workflow cannot deploy, restart services, or mutate the live database", () => {
  assert.doesNotMatch(workflow, /systemctl\s+(restart|reload|stop|start)/i);
  assert.doesNotMatch(workflow, /git\s+(reset|clean|checkout|switch)\b/i);
  assert.doesNotMatch(workflow, /prisma\s+migrate|prisma\s+db\s+push|dropdb|createdb/i);
  assert.doesNotMatch(workflow, /deploy\s+--force|rsync\s+.*--delete/i);
  assert.match(workflow, /No active service, Nginx config, database contents, or Live upload contents were changed/);
  const refreshScriptPath = path.resolve(process.cwd(), ".github/scripts/refresh-staging-candidate-frontend.sh");
  const refreshScript = fs.readFileSync(refreshScriptPath, "utf8");
  assert.match(refreshScript, /EXPECTED_CANDIDATE_HEAD/);
  assert.match(refreshScript, /EXPECTED_LIVE_API_CWD/);
  assert.match(refreshScript, /EXPECTED_LIVE_FRONTEND_ROOT/);
  assert.match(refreshScript, /inspect-staging-nginx-sitemap\.sh/);
  assert.match(refreshScript, /VITE_PAYMENT_FLOW_READY="true"/);
  assert.match(refreshScript, /serverLivePaymentsAllowed.*false/);
  assert.match(refreshScript, /persoona-staging-candidate-build-backups/);
  assert.match(refreshScript, /NO_API_RESTART=PASS/);
  assert.doesNotMatch(refreshScript, /systemctl (restart|reload|stop|start)/);
  assert.doesNotMatch(refreshScript, /prisma\s+migrate|prisma\s+db\s+push|dropdb|createdb/);
  assert.doesNotMatch(refreshScript, /\/var\/www\/persoona(\/|[" ]|$)/);
});

test("sanitized diagnostic artifact is retained even when diagnostics fail", () => {
  assert.match(workflow, /if:\s*always\(\)/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /retention-days:\s*7/);
});


test("operational capability audit is read-only and reports Staging backup/cutover prerequisites", () => {
  const auditPath = path.resolve(
    process.cwd(),
    ".github/scripts/inspect-staging-operations-access.sh"
  );
  const audit = fs.readFileSync(auditPath, "utf8");
  assert.match(audit, /\/var\/www\/persoona-staging-releases/);
  assert.match(audit, /for path in \/var\/www \/var\/www\/persoona-staging-releases/);
  assert.match(audit, /sudo -n -l/);
  assert.match(audit, /NOPASSWD:\[\[:space:\]\]\+ALL/);
  assert.doesNotMatch(audit, /\\\\\)[[:space:]]+ALL/);
  assert.match(audit, /STAGING_API_RESTART_RULE/);
  assert.match(audit, /NGINX_TEST_RULE/);
  assert.match(audit, /NGINX_CONFIG_DUMP_RULE/);
  assert.match(audit, /grep -Eq/);
  assert.match(audit, /NGINX_RELOAD_RULE/);
  assert.match(audit, /DATABASE_BACKUP_RULE/);
  assert.match(audit, /DATABASE_RESTORE_RULE/);
  assert.match(audit, /POSTGRESQL_BINDIR/);
  assert.match(audit, /LOCAL_RESTORE_TOOL/);
  assert.match(audit, /pg_ctl/);
  assert.match(audit, /createdb/);
  assert.match(audit, /FILESYSTEM_OPERATION_RULE/);
  assert.match(audit, /\/var\/backups\/persoona-staging/);
  assert.match(audit, /stat -Lc/);
  assert.match(audit, /df -Pk/);
  assert.match(runtimeInspector, /inspect-staging-operations-access\.sh/);
  assert.ok(workflow.includes("inspect-staging-operations-access.sh"));
  assert.match(audit, /does not execute sudo commands, create backups, write files/);
  assert.doesNotMatch(audit, /^\s*(?:systemctl\s+(?:restart|reload|start|stop)|nginx\s+-s\s+reload|pg_dump|pg_restore|(?:mkdir|mv|cp|ln|rsync|tar)\s)\b/im);
});


test("Staging migration marker synchronizes Candidate, verifies a fresh backup, applies only the two new pending additive migrations, then re-inspects", () => {
  assert.match(workflow, /STAGING_MIGRATION_TRIGGER:/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-MIGRATION/);
  assert.match(workflow, /migrate-staging-candidate-database\.mjs/);
  assert.match(workflow, /backup-staging-data\.mjs/);
  assert.match(workflow, /verify-staging-backup\.mjs/);
  assert.match(workflow, /CANDIDATE_BACKEND_REFRESH_TRIGGER/);
  assert.ok(
    workflow.indexOf("refresh-staging-candidate-backend.sh") <
    workflow.indexOf("migrate-staging-candidate-database.mjs"),
    "Candidate source must be synchronized before the migration runner executes."
  );
  assert.ok(
    workflow.indexOf('node "$tmp/backup-staging-data.mjs"') <
    workflow.indexOf('node "$tmp/migrate-staging-candidate-database.mjs"'),
    "A fresh verified Staging backup must precede migrate deploy."
  );
  assert.ok(
    workflow.indexOf("migrate-staging-candidate-database.mjs") <
    workflow.indexOf("<<'REMOTE_DIAGNOSTICS'"),
    "Read-only exact-head diagnostics must validate the database after migration."
  );
});


test("Staging database restore marker binds a fresh backup to the exact 64-migration Candidate before isolated restore", () => {
  const marker = workflow.indexOf("Exact Staging database restore marker confirmed");
  assert.notEqual(marker, -1);
  const end = workflow.indexOf('"$STAGING_BACKUP_TRIGGER" == "ops(staging): link Candidate uploads', marker);
  assert.notEqual(end, -1);
  const restoreBlock = workflow.slice(marker, end);
  for (const required of [
    "restore-test-staging-database.mjs",
    "backup-staging-data.mjs",
    "verify-staging-backup.mjs",
    "verify-staging-restore-evidence.mjs",
    "64-migration Staging backup",
    'expected_candidate_base="c700625f4f9eb380d8e45220654ca9921540b726"',
    "merge-base --is-ancestor",
    '[[ "$migration_count" == "64" ]]',
    'STAGING_BACKUP_SOURCE_SHA="$candidate_head"',
  ]) {
    assert.ok(restoreBlock.includes(required), "Missing exact Candidate restore guard: " + required);
  }
  assert.ok(
    restoreBlock.indexOf('node "$tmp/backup-staging-data.mjs"') <
    restoreBlock.indexOf('node "$tmp/verify-staging-backup.mjs"'),
    "The fresh current-state backup must be created before backup verification."
  );
  assert.ok(
    restoreBlock.indexOf('node "$tmp/verify-staging-backup.mjs"') <
    restoreBlock.indexOf('node "$tmp/restore-test-staging-database.mjs"'),
    "The exact fresh backup must be verified before isolated restore."
  );
  assert.ok(
    restoreBlock.indexOf('node "$tmp/restore-test-staging-database.mjs"') <
    restoreBlock.indexOf('node "$tmp/verify-staging-restore-evidence.mjs"'),
    "Restore evidence must be verified only after the isolated database restore succeeds."
  );
});