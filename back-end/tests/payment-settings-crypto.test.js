import assert from "node:assert/strict";
import { test } from "node:test";

process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
const { encryptPaymentSecret, decryptPaymentSecret } = await import("../src/utils/paymentSettings.crypto.js");

test("payment settings secret encryption round-trips with AES-256-GCM", () => {
  const value = "12345678-1234-1234-1234-123456789abc";
  const encrypted = encryptPaymentSecret(value);
  assert.notEqual(encrypted, value);
  assert.equal(decryptPaymentSecret(encrypted), value);
});

test("payment settings encryption uses a fresh nonce", () => {
  assert.notEqual(encryptPaymentSecret("merchant"), encryptPaymentSecret("merchant"));
});

test("tampered payment settings ciphertext is rejected", () => {
  const parts = encryptPaymentSecret("merchant").split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => decryptPaymentSecret(parts.join(".")));
});
