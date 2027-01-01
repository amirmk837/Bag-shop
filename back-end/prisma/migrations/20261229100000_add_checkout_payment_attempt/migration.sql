CREATE TYPE "CheckoutPaymentAttemptStatus" AS ENUM (
  'CREATED', 'REQUESTING', 'REQUESTED', 'PAID', 'FAILED', 'CANCELLED', 'NEEDS_REVIEW'
);

CREATE TABLE "CheckoutPaymentAttempt" (
  "id" SERIAL NOT NULL,
  "userId" INTEGER,
  "provider" TEXT NOT NULL DEFAULT 'ZARINPAL',
  "status" "CheckoutPaymentAttemptStatus" NOT NULL DEFAULT 'CREATED',
  "amountRial" INTEGER NOT NULL,
  "idempotencyKey" VARCHAR(80) NOT NULL,
  "requestFingerprint" CHAR(64) NOT NULL,
  "checkoutSnapshotEncrypted" TEXT NOT NULL,
  "merchantIdSnapshotEncrypted" TEXT,
  "providerEnvironment" "PaymentGatewayEnvironment",
  "authority" TEXT,
  "refId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CheckoutPaymentAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CheckoutPaymentAttempt_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

ALTER TABLE "Payment" ADD COLUMN "checkoutAttemptId" INTEGER;

CREATE UNIQUE INDEX "CheckoutPaymentAttempt_idempotencyKey_key" ON "CheckoutPaymentAttempt"("idempotencyKey");
CREATE UNIQUE INDEX "CheckoutPaymentAttempt_authority_key" ON "CheckoutPaymentAttempt"("authority");
CREATE UNIQUE INDEX "CheckoutPaymentAttempt_refId_key" ON "CheckoutPaymentAttempt"("refId");
CREATE INDEX "CheckoutPaymentAttempt_userId_status_createdAt_idx" ON "CheckoutPaymentAttempt"("userId", "status", "createdAt");
CREATE INDEX "CheckoutPaymentAttempt_status_createdAt_idx" ON "CheckoutPaymentAttempt"("status", "createdAt");
CREATE UNIQUE INDEX "Payment_checkoutAttemptId_key" ON "Payment"("checkoutAttemptId");

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_checkoutAttemptId_fkey"
  FOREIGN KEY ("checkoutAttemptId") REFERENCES "CheckoutPaymentAttempt"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
