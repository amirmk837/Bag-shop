import test from "node:test";
import assert from "node:assert/strict";
import {
  EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
  PRODUCTION_MIGRATION_BASELINE,
  checkMigrationHistory,
  inspectMigrationSql,
  validateMigrationSnapshot,
} from "./check-additive-migrations.mjs";

const basePath =
  "back-end/prisma/migrations/20260101000000_existing/migration.sql";
const newPath =
  "back-end/prisma/migrations/20270101000000_add_table/migration.sql";
const manifest = {
  productionCommit: PRODUCTION_MIGRATION_BASELINE,
  files: [{ path: basePath, sha: "a".repeat(40) }],
};

test("allows additive tables, nullable columns, indexes and foreign keys", () => {
  const violations = inspectMigrationSql(
    'CREATE TABLE "Example" ("id" SERIAL PRIMARY KEY, "value" TEXT);' +
    'ALTER TABLE "Payment" ADD COLUMN "newKey" VARCHAR(80);' +
    'CREATE UNIQUE INDEX "Example_key" ON "Example"("value");' +
    'ALTER TABLE "Example" ADD CONSTRAINT "Example_user_fkey" ' +
    'FOREIGN KEY ("id") REFERENCES "User"("id") ON DELETE CASCADE;',
  );
  assert.deepEqual(violations, []);
});

test("allows intentionally empty compatibility migrations", () => {
  assert.deepEqual(
    inspectMigrationSql("-- Intentionally empty compatibility migration.\n"),
    [],
  );
});

test("rejects DROP, TRUNCATE and DELETE operations", () => {
  for (const sql of [
    'DROP TABLE "Order";',
    'ALTER TABLE "Payment" DROP COLUMN "amount";',
    'TRUNCATE TABLE "Order";',
    'DELETE FROM "Payment" WHERE "id" = 1;',
  ]) {
    assert.ok(inspectMigrationSql(sql).length > 0, sql);
  }
});

test("rejects data rewrites and existing-column type changes", () => {
  assert.ok(
    inspectMigrationSql('UPDATE "Product" SET "price" = 0;')
      .some((item) => item.code === "UPDATE_ROWS"),
  );
  assert.ok(
    inspectMigrationSql('ALTER TABLE "Product" ALTER COLUMN "price" TYPE BIGINT;')
      .some((item) => item.code === "COLUMN_TYPE_REWRITE"),
  );
  assert.ok(
    inspectMigrationSql('ALTER TABLE "Product" ALTER COLUMN "name" SET NOT NULL;')
      .some((item) => item.code === "SET_NOT_NULL"),
  );
  assert.ok(
    inspectMigrationSql(
      'WITH target AS (SELECT "id" FROM "Product") ' +
      'UPDATE "Product" SET "price" = 0 WHERE "id" IN (SELECT "id" FROM target);',
    ).some((item) => item.code === "UPDATE_ROWS"),
  );
});

test("rejects NOT NULL columns without a default on existing tables", () => {
  const violations = inspectMigrationSql(
    'ALTER TABLE "User" ADD COLUMN "newFlag" BOOLEAN NOT NULL;',
  );
  assert.ok(violations.some((item) => item.code === "NOT_NULL_WITHOUT_DEFAULT"));
  assert.deepEqual(
    inspectMigrationSql(
      'ALTER TABLE "User" ADD COLUMN "newFlag" BOOLEAN NOT NULL DEFAULT false;',
    ),
    [],
  );
});

test("ignores comments, string literals and quoted identifiers", () => {
  const violations = inspectMigrationSql(
    '-- DROP TABLE "User";\n' +
    '/* DELETE FROM "Order"; */\n' +
    'CREATE TABLE "Drop" ("body" TEXT DEFAULT \'do not run DROP TABLE here\');',
  );
  assert.deepEqual(violations, []);
});

test("rejects DO blocks and stored functions whose bodies are not statically inspected", () => {
  assert.ok(
    inspectMigrationSql("DO $$ BEGIN EXECUTE 'DROP TABLE test'; END $$;")
      .some((item) => item.code === "DYNAMIC_SQL"),
  );
  assert.ok(
    inspectMigrationSql('CREATE FUNCTION "unsafe"() RETURNS void AS $$ BEGIN END $$ LANGUAGE plpgsql;')
      .some((item) => item.code === "PROCEDURAL_OBJECT"),
  );
});

test("accepts a pinned baseline snapshot and additive new migration", () => {
  const result = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map([
      [basePath, "a".repeat(40)],
      [newPath, "b".repeat(40)],
    ]),
    readFile: () => 'CREATE TABLE "NewTable" ("id" SERIAL PRIMARY KEY);',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.added, [newPath]);
});

test("rejects edits and deletions of baseline migration files", () => {
  const changed = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map([[basePath, "c".repeat(40)]]),
    readFile: () => "",
  });
  assert.equal(changed.ok, false);
  assert.match(changed.errors.join("\n"), /was modified/);

  const missing = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map(),
    readFile: () => "",
  });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join("\n"), /is missing/);
});

test("rejects unsafe SQL and unexpected files in new migrations", () => {
  const unsafe = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map([
      [basePath, "a".repeat(40)],
      [newPath, "b".repeat(40)],
    ]),
    readFile: () => 'DROP TABLE "Order";',
  });
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.errors.join("\n"), /DROP_OPERATION/);

  const unexpected = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map([
      [basePath, "a".repeat(40)],
      ["back-end/prisma/migrations/notes.md", "d".repeat(40)],
    ]),
    readFile: () => "",
  });
  assert.equal(unexpected.ok, false);
  assert.match(unexpected.errors.join("\n"), /Unexpected file added/);
});

test("fails if the pinned manifest or Production commit is changed", () => {
  const alteredManifest = validateMigrationSnapshot({
    manifest: {...manifest, productionCommit:"f".repeat(40)},
    manifestBlobSha: EXPECTED_BASELINE_MANIFEST_BLOB_SHA,
    currentFiles: new Map([[basePath, "a".repeat(40)]]),
  });
  assert.equal(alteredManifest.ok, false);
  assert.match(alteredManifest.errors.join("\n"), /does not match the pinned baseline/);

  const alteredBlob = validateMigrationSnapshot({
    manifest,
    manifestBlobSha: "0".repeat(40),
    currentFiles: new Map([[basePath, "a".repeat(40)]]),
  });
  assert.equal(alteredBlob.ok, false);
  assert.match(alteredBlob.errors.join("\n"), /manifest was modified/);
});

test("fails closed if the Git snapshot cannot be read", () => {
  const result = checkMigrationHistory({
    runGit: () => { throw new Error("git tree unavailable"); },
    readFile: () => JSON.stringify(manifest),
  });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /git tree unavailable/);
});
