import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const migrationPath = path.resolve("prisma/migrations/20261229100000_add_checkout_payment_attempt/migration.sql");

test("post-verification checkout migration is additive and preserves existing payment/order rows", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /CREATE TABLE "CheckoutPaymentAttempt"/);
  assert.match(sql, /ALTER TABLE "Payment" ADD COLUMN "checkoutAttemptId" INTEGER/);
  assert.match(sql, /ON DELETE SET NULL/);
  assert.doesNotMatch(sql, /DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i);
  assert.doesNotMatch(sql, /ALTER TABLE "Payment" ALTER COLUMN "orderId" DROP NOT NULL/i);
});
