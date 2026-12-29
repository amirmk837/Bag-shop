import assert from "node:assert/strict";
import { test } from "node:test";

// This unit test imports the application config indirectly through the crypto
// utility, so provide deterministic non-production environment values first.
process.env.NODE_ENV = "test";
process.env.STAGING_ENVIRONMENT = "false";
process.env.PORT = "5000";
process.env.JWT_SECRET = "test-only-jwt-secret-with-at-least-32-characters";
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/persoona_test";
process.env.FRONTEND_ORIGINS = "http://localhost:3000";
process.env.FRONTEND_URL = "";
process.env.TRUST_PROXY = "false";
process.env.ZARINPAL_SANDBOX = "false";
process.env.PAYMENT_CALLBACK_URL = "";
process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.ZARINPAL_LIVE_PAYMENTS_ALLOWED = "false";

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
