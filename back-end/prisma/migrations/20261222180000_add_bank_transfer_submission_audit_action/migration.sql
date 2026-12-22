-- The initial bank-transfer migration omitted the receipt-submission audit action.
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_SUBMITTED';
