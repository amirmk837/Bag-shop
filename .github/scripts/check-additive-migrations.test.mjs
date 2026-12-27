import test from "node:test";
import assert from "node:assert/strict";
import {
  checkMigrationHistory,
  inspectMigrationSql,
} from "./check-additive-migrations.mjs";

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
});

test("rejects NOT NULL columns without a default on existing tables", () => {
  const violations = inspectMigrationSql(
    'ALTER TABLE "User" ADD COLUMN "newFlag" BOOLEAN NOT NULL;',
  );
  assert.ok(violations.some((item) => item.code === "NOT_NULL_WITHOUT_DEFAULT"));
});

test("does not mistake comments, string literals or quoted identifiers for SQL operations", () => {
  const violations = inspectMigrationSql(
    '-- DROP TABLE "User";\n' +
    '/* DELETE FROM "Order"; */\n' +
    'CREATE TABLE "Drop" ("body" TEXT DEFAULT \'do not run DROP TABLE here\');',
  );
  assert.deepEqual(violations, []);
});

test("allows only new migration files and rejects edits to deployed history", () => {
  const addedPath =
    "back-end/prisma/migrations/20270101000000_add_table/migration.sql";
  const added = checkMigrationHistory({
    baseline: "baseline",
    head: "HEAD",
    runGit: (args) => {
      if (args[0] === "merge-base") return "";
      if (args[0] === "diff") return "A\0" + addedPath + "\0";
      throw new Error("Unexpected git call: " + args[0]);
    },
    readFile: () => 'CREATE TABLE "NewTable" ("id" SERIAL PRIMARY KEY);',
  });
  assert.equal(added.ok, true);
  assert.deepEqual(added.added, [addedPath]);

  const changed = checkMigrationHistory({
    baseline: "baseline",
    head: "HEAD",
    runGit: (args) => {
      if (args[0] === "merge-base") return "";
      return "M\0back-end/prisma/migrations/20260101000000_old/migration.sql\0";
    },
  });
  assert.equal(changed.ok, false);
  assert.match(changed.errors.join("\n"), /Historical migration file changed/);
});

test("rejects renamed or deleted historical migration files", () => {
  for (const status of [
    "D\0back-end/prisma/migrations/20260101000000_old/migration.sql\0",
    "R100\0back-end/prisma/migrations/20260101000000_old/migration.sql\0back-end/prisma/migrations/20270101000000_renamed/migration.sql\0",
  ]) {
    const result = checkMigrationHistory({
      baseline: "baseline",
      runGit: (args) => args[0] === "merge-base" ? "" : status,
    });
    assert.equal(result.ok, false);
    assert.match(result.errors.join("\n"), /Historical migration file changed/);
  }
});

test("fails closed when the pinned Production baseline is not in candidate history", () => {
  const result = checkMigrationHistory({
    baseline: "missing-baseline",
    runGit: () => { throw new Error("not an ancestor"); },
  });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /not an ancestor/);
});

test("rejects dynamic SQL and CREATE OR REPLACE", () => {
  assert.ok(
    inspectMigrationSql('DO $$ BEGIN EXECUTE \'DROP TABLE "Order"\'; END $$;')
      .some((item) => item.code === "DYNAMIC_SQL"),
  );
  assert.ok(
    inspectMigrationSql('CREATE OR REPLACE VIEW "ActiveOrders" AS SELECT 1;')
      .some((item) => item.code === "REPLACE_EXISTING_OBJECT"),
  );
});
