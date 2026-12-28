import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const wrapper = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/persoona-staging-cutover-root.sh"), "utf8");
const nginx = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/nginx-staging-root.py"), "utf8");
const evidence = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/verify-staging-restore-evidence.mjs"), "utf8");
const privateFileIo = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/private-file-io.mjs"), "utf8");

test("Staging cutover wrapper has a fixed caller, target and no user-controlled arguments", () => {
  assert.match(wrapper, /SUDO_USER:-.*EXPECTED_CALLER/);
  assert.match(wrapper, /\[\[ "\$#" -eq 0 \]\]/);
  assert.match(wrapper, /persoona-staging-api\.service/);
  assert.match(wrapper, /\/var\/www\/persoona-staging-candidate/);
  assert.match(wrapper, /\/etc\/nginx\/conf\.d\/persoona-staging\.conf/);
  assert.match(wrapper, /EXPECTED_CANDIDATE_HEAD/);
  assert.match(wrapper, /EXPECTED_VITE_BLOB_SHA/);
  assert.match(wrapper, /paymentFlowReady/);
  assert.match(wrapper, /CANDIDATE_ROOT="\/var\/www\/persoona-staging-candidate"/);
  assert.match(wrapper, /LIVE_ROOT="\/var\/www\/persoona-staging"/);
  assert.doesNotMatch(wrapper, /(?:WorkingDirectory=|readlink -f |cp -a -- )"\/var\/www\/persoona(\/|[" ]|$)/);
});

test("cutover backs up and rolls back only the Staging unit/drop-in and Nginx file", () => {
  assert.match(wrapper, /ROLLBACK_ROOT=.*persoona-staging-cutover/);
  assert.match(wrapper, /systemd-dropins\.tar\.gz/);
  assert.match(wrapper, /rollback\(\)/);
  assert.match(wrapper, /NGINX_CHANGE_ATTEMPTED/);
  assert.match(wrapper, /STAGING_CUTOVER_ROLLBACK=PASS/);
  assert.match(wrapper, /NGINX_BIN" -t/);
  assert.match(wrapper, /systemctl/);
  assert.match(wrapper, /DATABASE_RESTORE_EVIDENCE=PASS/);
  assert.match(wrapper, /PRIVATE_FILE_IO_HELPER/);
  assert.match(wrapper, /require_root_file "\$PRIVATE_FILE_IO_HELPER"/);
  assert.doesNotMatch(wrapper, /prisma\s+migrate|prisma\s+db\s+push|dropdb|createdb/);
  assert.doesNotMatch(wrapper, /systemctl\s+(restart|reload|start|stop)\s+persoona-api/);
});

test("cutover requires the isolated Sandbox runtime and public health checks", () => {
  assert.match(wrapper, /ZARINPAL_SANDBOX=true/);
  assert.match(wrapper, /ZARINPAL_LIVE_PAYMENTS_ALLOWED=false/);
  assert.match(wrapper, /PAYMENT_CALLBACK_URL=https:\/\/staging-api\.persoona\.ir\/api\/payments\/callback/);
  assert.match(wrapper, /staging-api\.persoona\.ir/);
  assert.match(wrapper, /staging\.persoona\.ir/);
  assert.match(wrapper, /CANDIDATE_DIST\/index\.html/);
});

test("Nginx editor scopes the change to one exact Staging TLS server-level root", () => {
  assert.match(nginx, /staging\.persoona\.ir/);
  assert.match(nginx, /tls_443/);
  assert.match(nginx, /len\(roots\) != 1/);
  assert.match(nginx, /NGINX_STAGING_ROOT_EDIT/);
  assert.match(nginx, /os\.replace/);
  assert.doesNotMatch(nginx, /\/var\/www\/persoona\/front-end\/dist/);
});

test("restore evidence requires isolated read-only Postgres 16 and all Candidate migrations", () => {
  assert.match(privateFileIo, /O_NOFOLLOW/);
  assert.match(privateFileIo, /O_EXCL/);
  assert.match(evidence, /STAGING_ONLY/);
  assert.match(evidence, /persoona_staging/);
  assert.match(evidence, /READ_ONLY/);
  assert.match(evidence, /local-postgresql-unix-socket/);
  assert.match(evidence, /networkListener !== "disabled"/);
  assert.match(evidence, /postgresMajorVersion !== 16/);
  assert.match(evidence, /restoredAppliedMigrations !== REQUIRED_MIGRATIONS/);
  assert.match(evidence, /temporaryClusterRemoved !== true/);
});
