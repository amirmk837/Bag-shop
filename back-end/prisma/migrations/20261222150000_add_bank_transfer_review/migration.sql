CREATE TYPE "BankTransferReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'UNDER_REVIEW';
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

CREATE TABLE "BankTransferAccount" (
  "id" SERIAL NOT NULL,
  "bankName" VARCHAR(80) NOT NULL,
  "accountHolder" VARCHAR(120) NOT NULL,
  "cardNumber" VARCHAR(19) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdById" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BankTransferAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankTransferSubmission" (
  "id" SERIAL NOT NULL,
  "paymentId" INTEGER NOT NULL,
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
  CONSTRAINT "BankTransferSubmission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BankTransferSubmission_paymentId_key" ON "BankTransferSubmission"("paymentId");
CREATE UNIQUE INDEX "BankTransferSubmission_receiptStorageKey_key" ON "BankTransferSubmission"("receiptStorageKey");
CREATE INDEX "BankTransferAccount_isActive_sortOrder_idx" ON "BankTransferAccount"("isActive", "sortOrder");
CREATE INDEX "BankTransferSubmission_status_createdAt_idx" ON "BankTransferSubmission"("status", "createdAt");

ALTER TABLE "BankTransferAccount" ADD CONSTRAINT "BankTransferAccount_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BankTransferSubmission" ADD CONSTRAINT "BankTransferSubmission_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BankTransferSubmission" ADD CONSTRAINT "BankTransferSubmission_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "BankTransferAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BankTransferSubmission" ADD CONSTRAINT "BankTransferSubmission_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_ACCOUNT_CREATED';
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_ACCOUNT_UPDATED';

ALTER TABLE "Payment"
  ADD COLUMN "bankTransferAccountId" INTEGER,
  ADD COLUMN "bankTransferBankNameSnapshot" VARCHAR(80),
  ADD COLUMN "bankTransferAccountHolderSnapshot" VARCHAR(120),
  ADD COLUMN "bankTransferCardNumberSnapshot" VARCHAR(19);

CREATE INDEX "Payment_bankTransferAccountId_idx" ON "Payment"("bankTransferAccountId");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_bankTransferAccountId_fkey"
  FOREIGN KEY ("bankTransferAccountId") REFERENCES "BankTransferAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BankTransferSettings" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "reviewHoursText" VARCHAR(240) NOT NULL DEFAULT 'رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.',
  "updatedById" INTEGER,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BankTransferSettings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "BankTransferSettings" ("id", "reviewHoursText", "updatedAt")
VALUES (1, 'رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_SETTINGS_UPDATED';

ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_EXPIRED_UNSUBMITTED';
