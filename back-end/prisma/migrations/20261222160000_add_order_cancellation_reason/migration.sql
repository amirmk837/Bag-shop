-- Add an auditable reason for order cancellation without rewriting existing order history.
ALTER TABLE "Order"
ADD COLUMN "cancellationReason" TEXT;
