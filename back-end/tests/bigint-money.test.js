import test from "node:test";
import assert from "node:assert/strict";
import { productSchema } from "../src/validators/product.validator.js";
import { serializeBigIntValue } from "../src/middlewares/bigintJson.middleware.js";

test("product prices above PostgreSQL INTEGER are accepted when safely representable", () => {
  const result = productSchema.safeParse({
    productCode: "BIGINT-PRICE-TEST",
    title: "Big integer price test",
    categoryId: 1,
    count: 1,
    color: "",
    price: 3_131_231_231,
    discountedPrice: 3_000_000_000,
    images: [],
  });

  assert.equal(result.success, true);
});

test("product prices outside JavaScript safe integer range are rejected", () => {
  const result = productSchema.safeParse({
    productCode: "UNSAFE-PRICE-TEST",
    title: "Unsafe price test",
    categoryId: 1,
    count: 1,
    color: "",
    price: Number.MAX_SAFE_INTEGER + 1,
    images: [],
  });

  assert.equal(result.success, false);
});

test("BigInt JSON serialization preserves safe integers as numbers", () => {
  assert.deepEqual(
    serializeBigIntValue({
      price: 3_131_231_231n,
      order: { totalAmount: 12_500n },
    }),
    {
      price: 3_131_231_231,
      order: { totalAmount: 12_500 },
    },
  );
});

test("BigInt JSON serialization preserves unsafe integers as strings", () => {
  assert.equal(
    serializeBigIntValue(9_007_199_254_740_992n),
    "9007199254740992",
  );
});
