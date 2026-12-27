import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  parseStagingDatabaseUrl,
  reconcileMigrationHistory
} from "./inspect-staging-database.mjs";

const scriptPath = fileURLToPath(new URL("./inspect-staging-database.mjs", import.meta.url));
const script = fs.readFileSync(scriptPath, "utf8");

test("accepts only the dedicated Staging PostgreSQL database and a non-Production role", () => {
  const valid = parseStagingDatabaseUrl(
    "postgresql://staging_role:private-value@127.0.0.1:5432/persoona_staging?schema=public"
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.databaseName, "persoona_staging");
  assert.equal(valid.configuredRoleIsNonProduction, true);

  const productionDatabase = parseStagingDatabaseUrl(
    "postgresql://staging_role:private-value@127.0.0.1:5432/persoona"
  );
  assert.equal(productionDatabase.ok, false);
  assert.match(productionDatabase.reason, /no connection was attempted/);

  const productionRole = parseStagingDatabaseUrl(
    "postgresql://persoona_app:private-value@127.0.0.1:5432/persoona_staging"
  );
  assert.equal(productionRole.ok, false);
  assert.match(productionRole.reason, /no connection was attempted/);

  const otherSchema = parseStagingDatabaseUrl(
    "postgresql://staging_role:private-value@127.0.0.1:5432/persoona_staging?schema=tenant"
  );
  assert.equal(otherSchema.ok, false);
  assert.match(otherSchema.reason, /no connection was attempted/);
});

test("rejects missing, malformed and non-PostgreSQL database URLs without echoing values", () => {
  for (const value of ["", "not-a-url", "mysql://role:secret@localhost/persoona_staging"]) {
    const result = parseStagingDatabaseUrl(value);
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(result).includes("secret"), false);
  }
  assert.equal(parseStagingDatabaseUrl("").reason.includes("DATABASE_URL"), true);
});

test("matches applied Staging migration checksums and reports unapplied Candidate migrations", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)],
    ["20260102000000_new", "b".repeat(64)]
  ]);
  const database = [{
    migration_name: "20260101000000_existing",
    checksum: "a".repeat(64),
    finished_at: new Date("2026-01-01T00:00:00.000Z"),
    rolled_back_at: null
  }];

  const result = reconcileMigrationHistory(candidate, database);
  assert.equal(result.ok, true);
  assert.equal(result.appliedCount, 1);
  assert.equal(result.checksumMatchedCount, 1);
  assert.deepEqual(result.pendingNames, ["20260102000000_new"]);
  assert.deepEqual(result.databaseOnlyNames, []);
  assert.deepEqual(result.checksumMismatchNames, []);
});

test("blocks checksum mismatch, DB-only history, unfinished and duplicate active migrations", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)]
  ]);
  const database = [
    {
      migration_name: "20260101000000_existing",
      checksum: "c".repeat(64),
      finished_at: new Date("2026-01-01T00:00:00.000Z"),
      rolled_back_at: null
    },
    {
      migration_name: "20260102000000_db_only",
      checksum: "d".repeat(64),
      finished_at: new Date("2026-01-02T00:00:00.000Z"),
      rolled_back_at: null
    },
    {
      migration_name: "20260103000000_unfinished",
      checksum: "e".repeat(64),
      finished_at: null,
      rolled_back_at: null
    },
    {
      migration_name: "20260101000000_existing",
      checksum: "a".repeat(64),
      finished_at: new Date("2026-01-03T00:00:00.000Z"),
      rolled_back_at: null
    }
  ];

  const result = reconcileMigrationHistory(candidate, database);
  assert.equal(result.ok, false);
  assert.deepEqual(result.checksumMismatchNames, ["20260101000000_existing"]);
  assert.deepEqual(result.databaseOnlyNames, ["20260102000000_db_only"]);
  assert.deepEqual(result.failedNames, ["20260103000000_unfinished"]);
  assert.deepEqual(result.duplicateActiveNames, ["20260101000000_existing"]);
});

test("ignores rolled-back history rows when identifying the currently applied migration", () => {
  const candidate = new Map([
    ["20260101000000_existing", "a".repeat(64)]
  ]);
  const result = reconcileMigrationHistory(candidate, [{
    migration_name: "20260101000000_existing",
    checksum: "b".repeat(64),
    finished_at: null,
    rolled_back_at: new Date("2026-01-02T00:00:00.000Z")
  }]);

  assert.equal(result.ok, true);
  assert.equal(result.rolledBackCount, 1);
  assert.deepEqual(result.pendingNames, ["20260101000000_existing"]);
});

test("database inspection is read-only and does not print or log connection details", () => {
  assert.match(script, /BEGIN TRANSACTION READ ONLY/);
  assert.match(script, /SET LOCAL statement_timeout/);
  assert.match(script, /ROLLBACK/);
  assert.match(script, /DATABASE_URL/);
  assert.match(script, /connection details and secret values are withheld/);
  assert.doesNotMatch(script, /\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|ALTER\s+TABLE|CREATE\s+TABLE|GRANT\s+|REVOKE\s+)/i);
  assert.doesNotMatch(script, /console\.(log|error)\([^)]*(?:rawDatabaseUrl|connectionString|password|DATABASE_URL)/i);
});
