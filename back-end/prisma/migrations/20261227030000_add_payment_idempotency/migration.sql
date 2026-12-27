ALTER TABLE "Payment"
ADD COLUMN "idempotencyKey" VARCHAR(80),
ADD COLUMN "requestFingerprint" CHAR(64);

CREATE UNIQUE INDEX "Payment_idempotencyKey_key"
ON "Payment"("idempotencyKey");
