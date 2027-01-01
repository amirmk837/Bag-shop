ALTER TABLE "CheckoutPaymentAttempt"
  ADD COLUMN "bankTransferAccountId" INTEGER,
  ADD COLUMN "bankTransferBankNameSnapshot" VARCHAR(80),
  ADD COLUMN "bankTransferAccountHolderSnapshot" VARCHAR(120),
  ADD COLUMN "bankTransferCardNumberSnapshot" VARCHAR(19);

CREATE INDEX "CheckoutPaymentAttempt_bankTransferAccountId_idx"
  ON "CheckoutPaymentAttempt"("bankTransferAccountId");

ALTER TABLE "CheckoutPaymentAttempt"
  ADD CONSTRAINT "CheckoutPaymentAttempt_bankTransferAccountId_fkey"
  FOREIGN KEY ("bankTransferAccountId") REFERENCES "BankTransferAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BankTransferCheckoutSubmission" (
  "id" SERIAL NOT NULL,
  "checkoutAttemptId" INTEGER NOT NULL,
  "accountId" INTEGER,
  "bankNameSnapshot" VARCHAR(80) NOT NULL,
  "accountHolderSnapshot" VARCHAR(120) NOT NULL,
  "cardNumberSnapshot" VARCHAR(19) NOT NULL,
  "receiptStorageKey" VARCHAR(180) NOT NULL,
  "receiptMimeType" VARCHAR(40) NOT NULL,
  "receiptSize" INTEGER NOT NULL,
  "receiptSha256" CHAR(64) NOT NULL,
  "status" "BankTransferReviewStatus" NOT NULL DEFAULT 'PENDING',
  "customerNote" VARCHAR(500),
  "rejectionReason" VARCHAR(500),
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BankTransferCheckoutSubmission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BankTransferCheckoutSubmission_checkoutAttemptId_key"
  ON "BankTransferCheckoutSubmission"("checkoutAttemptId");
CREATE UNIQUE INDEX "BankTransferCheckoutSubmission_receiptStorageKey_key"
  ON "BankTransferCheckoutSubmission"("receiptStorageKey");
CREATE INDEX "BankTransferCheckoutSubmission_status_createdAt_idx"
  ON "BankTransferCheckoutSubmission"("status", "createdAt");

ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_checkoutAttemptId_fkey"
  FOREIGN KEY ("checkoutAttemptId") REFERENCES "CheckoutPaymentAttempt"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "BankTransferAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BankTransferCheckoutSubmission"
  ADD CONSTRAINT "BankTransferCheckoutSubmission_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
