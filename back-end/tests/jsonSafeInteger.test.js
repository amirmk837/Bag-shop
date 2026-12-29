import assert from "node:assert/strict";
import test from "node:test";
import { toJsonSafeInteger } from "../src/utils/jsonSafeInteger.js";

test("serializes safe bigint values as numbers and preserves larger values as strings", () => {
  assert.equal(toJsonSafeInteger(0n), 0);
  assert.equal(toJsonSafeInteger(1250000n), 1250000);
  assert.equal(toJsonSafeInteger(BigInt(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  assert.equal(toJsonSafeInteger(BigInt(Number.MAX_SAFE_INTEGER) + 1n), "9007199254740992");
  assert.equal(toJsonSafeInteger(BigInt(Number.MIN_SAFE_INTEGER) - 1n), "-9007199254740992");
});

test("preserves null and rejects values that could lose integer precision", () => {
  assert.equal(toJsonSafeInteger(null), null);
  assert.equal(toJsonSafeInteger(undefined), null);
  assert.throws(() => toJsonSafeInteger(Number.MAX_SAFE_INTEGER + 1), RangeError);
  assert.throws(() => toJsonSafeInteger("12.5"), TypeError);
});
