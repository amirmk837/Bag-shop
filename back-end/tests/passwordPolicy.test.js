import assert from "node:assert/strict";
import test from "node:test";
import { isValidPassword } from "../src/utils/passwordPolicy.js";

test("accepts printable ASCII passwords within the configured length", () => {
  assert.equal(isValidPassword("ValidPass123!"), true);
  assert.equal(isValidPassword("12345678"), true);
});

test("rejects passwords shorter than eight characters", () => {
  assert.equal(isValidPassword("Short1!"), false);
});

test("rejects passwords longer than 72 UTF-8 bytes", () => {
  assert.equal(isValidPassword("A".repeat(73)), false);
});

test("rejects whitespace, non-ASCII characters, and non-string values", () => {
  assert.equal(isValidPassword("Has Space1!"), false);
  assert.equal(isValidPassword("رمزعبور123"), false);
  assert.equal(isValidPassword(null), false);
  assert.equal(isValidPassword(12345678), false);
});
