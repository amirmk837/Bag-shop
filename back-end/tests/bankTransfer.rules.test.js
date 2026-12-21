import test from "node:test";
import assert from "node:assert/strict";
import {
  detectBankTransferReceiptMime,
  normalizeBankCardNumber,
  validateBankTransferAccountInput,
} from "../src/utils/bankTransfer.rules.js";

test("normalizes card number separators without changing digits", () => {
  assert.equal(normalizeBankCardNumber("6037-9918 1234-5678"), "6037991812345678");
});

test("accepts a valid bank transfer account", () => {
  assert.deepEqual(
    validateBankTransferAccountInput({ bankName: "بانک نمونه", accountHolder: "نام صاحب حساب", cardNumber: "6037991812345678", sortOrder: 2 }),
    { bankName: "بانک نمونه", accountHolder: "نام صاحب حساب", cardNumber: "6037991812345678", sortOrder: 2 },
  );
});

test("rejects malformed or oversized bank account data", () => {
  assert.throws(() => validateBankTransferAccountInput({ bankName: "", accountHolder: "x", cardNumber: "123", sortOrder: 0 }));
  assert.throws(() => validateBankTransferAccountInput({ bankName: "x".repeat(81), accountHolder: "x", cardNumber: "6037991812345678", sortOrder: 0 }));
  assert.throws(() => validateBankTransferAccountInput({ bankName: "بانک", accountHolder: "صاحب", cardNumber: "6037991812345678", sortOrder: -1 }));
});

test("detects image content from signatures instead of trusting file names", () => {
  assert.equal(detectBankTransferReceiptMime(Buffer.from([0xff, 0xd8, 0xff, 0x00])), "image/jpeg");
  assert.equal(detectBankTransferReceiptMime(Buffer.from([137,80,78,71,13,10,26,10])), "image/png");
  const webp = Buffer.alloc(12); webp.write("RIFF", 0); webp.write("WEBP", 8);
  assert.equal(detectBankTransferReceiptMime(webp), "image/webp");
  const avif = Buffer.alloc(12); avif.write("ftyp", 4); avif.write("avif", 8);
  assert.equal(detectBankTransferReceiptMime(avif), "image/avif");
  assert.equal(detectBankTransferReceiptMime(Buffer.from("not an image")), null);
  assert.equal(detectBankTransferReceiptMime("image/png"), null);
});

test("accepts only generated private receipt storage keys", async () => {
  const { isValidPrivateReceiptStorageKey } = await import("../src/utils/bankTransfer.rules.js");
  assert.equal(isValidPrivateReceiptStorageKey("550e8400-e29b-41d4-a716-446655440000.jpg"), true);
  assert.equal(isValidPrivateReceiptStorageKey("550e8400-e29b-41d4-a716-446655440000.avif"), true);
  assert.equal(isValidPrivateReceiptStorageKey("../receipt.jpg"), false);
  assert.equal(isValidPrivateReceiptStorageKey("550e8400-e29b-41d4-a716-446655440000.svg"), false);
  assert.equal(isValidPrivateReceiptStorageKey(""), false);
});
