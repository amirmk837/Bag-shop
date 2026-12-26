-- Keep the PostgreSQL enum aligned with Prisma's bank-transfer review audit actions.
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_APPROVED';
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'BANK_TRANSFER_REJECTED';
