import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parsePostgresMajor, parseRestoreSummary } from "./restore-test-staging-database.mjs";

test("restore rehearsal requires matching PostgreSQL major versions", () => {
  assert.equal(parsePostgresMajor("initdb (PostgreSQL) 16.16"), 16);
  assert.equal(parsePostgresMajor("postgres (PostgreSQL) 16.16"), 16);
  assert.equal(parsePostgresMajor("pg_restore (PostgreSQL) 16.16"), 16);
  assert.throws(() => parsePostgresMajor("not a PostgreSQL version"));
});

test("restored database must contain public tables and all applied Staging migrations", () => {
  assert.deepEqual(parseRestoreSummary("87|61\n"), { tableCount:87, migrationCount:61 });
  assert.throws(() => parseRestoreSummary("0|61"));
  assert.throws(() => parseRestoreSummary("87|60"));
  assert.throws(() => parseRestoreSummary("87|not-a-number"));
});

test("restore rehearsal is isolated from live Staging and Production targets", () => {
  const script=fs.readFileSync(path.resolve(process.cwd(),".github/scripts/restore-test-staging-database.mjs"),"utf8");
  assert.match(script,/listen_addresses=''/);
  assert.match(script,/unix_socket_directories/);
  assert.match(script,/--auth-host=reject/);
  assert.match(script,/BEGIN TRANSACTION READ ONLY/);
  assert.match(script,/transaction_read_only/);
  assert.match(script,/persoona_staging/);
  assert.match(script,/persoona_app/);
  assert.match(script,/--exit-on-error/);
  assert.match(script,/database-restore-rehearsal\.json/);
  assert.match(script,/temporaryClusterRemoved: true/);
  assert.match(script,/hashFile\(backup\.dumpPath\)/);
  assert.match(script,/createRequire/);
  assert.doesNotMatch(script,/systemctl["\s,]+(?:restart|stop|start|reload)/i);
  assert.doesNotMatch(script,/nginx\s+-s\s+reload|prisma\s+migrate|prisma\s+db\s+push/i);
  assert.doesNotMatch(script,/console\.(?:log|error)\([^)]*(?:DATABASE_URL|connectionString|password)/i);
});
