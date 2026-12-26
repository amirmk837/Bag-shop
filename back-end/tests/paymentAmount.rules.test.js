import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DATABASE_INT,
  MAX_ORDER_AMOUNT_TOMAN,
  toZarinpalAmountRial,
} from "../src/services/paymentAmount.rules.js";

test("converts Toman BigInt order totals to Rial exactly", () => {
  assert.equal(toZarinpalAmountRial(125000n), 1250000);
  assert.equal(toZarinpalAmountRial("125000"), 1250000);
  assert.equal(toZarinpalAmountRial(125000), 1250000);
});

test("accepts the largest amount representable by Payment.amountRial", () => {
  assert.equal(toZarinpalAmountRial(BigInt(MAX_ORDER_AMOUNT_TOMAN)), MAX_DATABASE_INT);
});

test("rejects amounts outside the database integer boundary", () => {
  assert.equal(toZarinpalAmountRial(BigInt(MAX_ORDER_AMOUNT_TOMAN) + 1n), null);
  assert.equal(toZarinpalAmountRial(BigInt(Number.MAX_SAFE_INTEGER) + 1n), null);
});

test("rejects zero, negative, fractional, malformed and unsupported values", () => {
  for (const value of [0, -1, 0.1, "12.5", "invalid", null, undefined, {}, true]) {
    assert.equal(toZarinpalAmountRial(value), null, String(value));
  }
});
