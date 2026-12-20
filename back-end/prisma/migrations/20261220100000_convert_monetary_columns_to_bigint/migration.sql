-- Widen monetary columns to PostgreSQL BIGINT without changing existing values.
ALTER TABLE "Product"
  ALTER COLUMN "price" TYPE BIGINT USING "price"::BIGINT,
  ALTER COLUMN "discountedPrice" TYPE BIGINT USING "discountedPrice"::BIGINT;

ALTER TABLE "Order"
  ALTER COLUMN "totalAmount" TYPE BIGINT USING "totalAmount"::BIGINT,
  ALTER COLUMN "shippingCost" TYPE BIGINT USING "shippingCost"::BIGINT;

ALTER TABLE "OrderItem"
  ALTER COLUMN "unitPrice" TYPE BIGINT USING "unitPrice"::BIGINT,
  ALTER COLUMN "subtotal" TYPE BIGINT USING "subtotal"::BIGINT;
