import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("card-transfer post-approval migration is additive and preserves legacy payment/order constraints", () => {
  const migrationPath = path.resolve("prisma/migrations/20261229130000_add_bank_transfer_checkout_after_review/migration.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");
  const schema = fs.readFileSync(path.resolve("prisma/schema.prisma"), "utf8");

  assert.match(sql, /ALTER TABLE "CheckoutPaymentAttempt"[\s\S]*ADD COLUMN "bankTransferAccountId" INTEGER/);
  assert.match(sql, /CREATE TABLE "BankTransferCheckoutSubmission"/);
  assert.match(sql, /"checkoutAttemptId" INTEGER NOT NULL/);
  assert.match(sql, /ON DELETE RESTRICT/);
  assert.match(sql, /CREATE UNIQUE INDEX "BankTransferCheckoutSubmission_checkoutAttemptId_key"/);
  assert.doesNotMatch(sql, /DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i);
  assert.doesNotMatch(sql, /ALTER TABLE "Payment" ALTER COLUMN "orderId" DROP NOT NULL/i);

  assert.match(schema, /model BankTransferCheckoutSubmission/);
  assert.match(schema, /model Payment \{[\s\S]*?orderId Int\n\s+order\s+Order/);
  assert.match(schema, /checkoutAttemptId Int\? @unique/);
});
