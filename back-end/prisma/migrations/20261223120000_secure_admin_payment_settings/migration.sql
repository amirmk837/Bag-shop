-- Additive payment-settings hardening. Existing merchantId and payment snapshots are preserved.
ALTER TYPE "UserPermission" ADD VALUE IF NOT EXISTS 'MANAGE_PAYMENT_SETTINGS';
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'PAYMENT_SETTINGS_UPDATED';
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'PAYMENT_SETTINGS_SECRET_REVEALED';

CREATE TYPE "PaymentGatewayEnvironment" AS ENUM ('SANDBOX', 'PRODUCTION');

ALTER TABLE "PaymentSettings"
  ADD COLUMN "merchantIdCiphertext" TEXT,
  ADD COLUMN "environment" "PaymentGatewayEnvironment",
  ADD COLUMN "callbackUrl" VARCHAR(2048);

ALTER TABLE "Payment"
  ADD COLUMN "providerEnvironment" "PaymentGatewayEnvironment";

ALTER TABLE "Payment"
  ADD COLUMN "merchantIdSnapshotEncrypted" TEXT;
