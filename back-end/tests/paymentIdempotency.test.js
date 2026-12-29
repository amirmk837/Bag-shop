import assert from "node:assert/strict";
import test from "node:test";
import {
  createPaymentRequestFingerprint,
  validatePaymentIdempotencyKey,
} from "../src/utils/paymentIdempotency.js";

test("payment idempotency keys accept bounded URL/header-safe tokens", () => {
  const key = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(validatePaymentIdempotencyKey(key), key);
  assert.equal(validatePaymentIdempotencyKey(`  ${key}  `), key);
});

test("payment idempotency keys reject missing, short, and unsafe values", () => {
  for (const key of [undefined, null, "", "short", "has spaces in this key", "x".repeat(81)]) {
    assert.throws(
      () => validatePaymentIdempotencyKey(key),
      (error) => error?.status === 400,
    );
  }
});

test("request fingerprints are deterministic and change when request payload changes", () => {
  const first = { userId: 7, provider: "BANK_TRANSFER", shippingMethodId: 2, accountId: 3 };
  assert.equal(createPaymentRequestFingerprint(first), createPaymentRequestFingerprint({ ...first }));
  assert.notEqual(
    createPaymentRequestFingerprint(first),
    createPaymentRequestFingerprint({ ...first, accountId: 4 }),
  );
  assert.match(createPaymentRequestFingerprint(first), /^[a-f0-9]{64}$/);
});
