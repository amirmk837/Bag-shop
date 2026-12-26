import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_ORDER_AMOUNT_TOMAN,
  getVerifiedZarinpalReference,
  toSafeRialAmount,
} from "../src/utils/paymentAmount.rules.js";

test("converts safe toman amounts to rial without overflow", () => {
  assert.equal(toSafeRialAmount(100), 1000);
  assert.equal(toSafeRialAmount(1n), 10);
  assert.equal(toSafeRialAmount(MAX_ORDER_AMOUNT_TOMAN), 2147483640);
});

test("rejects invalid and out-of-range payment amounts", () => {
  for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_ORDER_AMOUNT_TOMAN + 1, "not-a-number"]) {
    assert.equal(toSafeRialAmount(value), null);
  }
  assert.equal(toSafeRialAmount(0n), null);
});

test("accepts only successful gateway verification with a non-empty reference", () => {
  assert.equal(getVerifiedZarinpalReference({ code: 100, refId: 12345 }), "12345");
  assert.equal(getVerifiedZarinpalReference({ code: 101, refId: " 67890 " }), "67890");
  assert.equal(getVerifiedZarinpalReference({ code: 100, refId: "" }), null);
  assert.equal(getVerifiedZarinpalReference({ code: 99, refId: 123 }), null);
  assert.equal(getVerifiedZarinpalReference(null), null);
});
