import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const wrapper = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/persoona-staging-cutover-root.sh"), "utf8");
const nginx = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/nginx-staging-root.py"), "utf8");
const evidence = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/verify-staging-restore-evidence.mjs"), "utf8");
const privateFileIo = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/private-file-io.mjs"), "utf8");
const frontendSwap = fs.readFileSync(path.resolve(process.cwd(), ".github/scripts/staging-frontend-swap-root.py"), "utf8");

test("Staging cutover wrapper has a fixed caller, target and no user-controlled arguments", () => {
  assert.match(wrapper, /SUDO_USER:-.*EXPECTED_CALLER/);
  assert.match(wrapper, /\[\[ "\$#" -eq 0 \]\]/);
  assert.match(wrapper, /persoona-staging-api\.service/);
  assert.match(wrapper, /\/var\/www\/persoona-staging-candidate/);
  assert.match(wrapper, /\/etc\/nginx\/conf\.d\/persoona-staging\.conf/);
  assert.match(wrapper, /EXPECTED_CANDIDATE_HEAD/);
  assert.match(wrapper, /EXPECTED_CANDIDATE_HEAD="c700625f4f9eb380d8e45220654ca9921540b726"/);
  assert.match(wrapper, /EXPECTED_VITE_BLOB_SHA="1af173c94e1fe9f127d6896172eda8b56964daf7"/);
  assert.match(wrapper, /EXPECTED_VITE_BLOB_SHA/);
  assert.match(wrapper, /paymentFlowReady/);
  assert.match(wrapper, /CANDIDATE_ROOT="\/var\/www\/persoona-staging-candidate"/);
  assert.match(wrapper, /LIVE_ROOT="\/var\/www\/persoona-staging"/);
  assert.doesNotMatch(wrapper, /(?:WorkingDirectory=|readlink -f |cp -a -- )"\/var\/www\/persoona(\/|[" ]|$)/);
});

test("frontend cutover is atomic at the existing Staging root and never reloads Nginx", () => {
  assert.match(wrapper, /FRONTEND_SWAP_HELPER/);
  assert.match(wrapper, /FRONTEND_SWAP_COMPLETED=1/);
  assert.match(wrapper, /FRONTEND_SWAP_HELPER" activate/);
  assert.match(wrapper, /FRONTEND_SWAP_HELPER" rollback/);
  assert.match(wrapper, /FRONTEND_SWAP_HELPER" discard/);
  assert.match(wrapper, /NGINX_STAGING_FRONTEND_ROOT=LIVE/);
  assert.doesNotMatch(wrapper, /NGINX_CHANGE_ATTEMPTED|NGINX_ROOT_HELPER" --apply|nginx -s reload|NGINX_BIN" -t/);
  assert.doesNotMatch(wrapper, /cp -a -- "\$NGINX_CONFIG"|nginx\.conf/);
  assert.match(frontendSwap, /RENAME_EXCHANGE/);
  assert.match(frontendSwap, /renameat2/);
  assert.match(frontendSwap, /O_NOFOLLOW/);
  assert.match(frontendSwap, /ALLOWED_REPLACEMENTS/);
  assert.match(frontendSwap, /refusing a non-atomic frontend switch/);
});

test("cutover backs up and rolls back only the Staging API drop-in and atomic frontend tree", () => {
  assert.match(wrapper, /ROLLBACK_ROOT=.*persoona-staging-cutover/);
  assert.match(wrapper, /systemd-dropins\.tar\.gz/);
  assert.match(wrapper, /rollback\(\)/);
  assert.match(wrapper, /STAGING_CUTOVER_ROLLBACK=PASS/);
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

test("Candidate and rollback API health checks use the Staging HTTPS vhost over loopback", () => {
  assert.match(wrapper, /--resolve\s+["']staging-api\.persoona\.ir:443:127\.0\.0\.1["']/);
  assert.match(wrapper, /https:\/\/staging-api\.persoona\.ir\//);
  assert.match(wrapper, /https:\/\/staging-api\.persoona\.ir\/api\/products/);
  assert.doesNotMatch(wrapper, /http:\/\/127\.0\.0\.1:5001/);
});

test("cutover waits for Candidate API and database-backed products readiness", () => {
  assert.match(wrapper, /CANDIDATE_API_HTTP_READY=false/);
  assert.match(wrapper, /PRODUCTS_API_HTTP_READY=false/);
  assert.match(wrapper, /ROLLBACK_API_HTTP_READY=false/);
  assert.match(wrapper, /Candidate API HTTPS root did not become ready after 30 attempts/);
  assert.match(wrapper, /Candidate Products API did not become ready with HTTP 200 and valid JSON after 30 attempts/);
  assert.match(wrapper, /candidate-api-root-error\.txt/);
  assert.match(wrapper, /candidate-products-error\.txt/);
  assert.match(wrapper, /rollback-api-health-error\.txt/);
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
  assert.match(evidence, /REQUIRED_MIGRATION_COUNTS\.includes\(evidence\.restoredAppliedMigrations\)/);
  assert.match(evidence, /restoredMigrationHistoryVerified !== true/);
  assert.match(evidence, /VERIFY_ALREADY_MIGRATED/);
  assert.match(evidence, /temporaryClusterRemoved !== true/);
});
