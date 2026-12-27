import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const envModule = new URL("../src/config/env.js", import.meta.url).href;
const baseEnv = {
  NODE_ENV: "production",
  JWT_SECRET: "test-only-secret-that-is-long-enough-for-validation",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/persoona_staging",
  PORT: "5001",
  FRONTEND_ORIGINS: "https://staging.persoona.ir",
  FRONTEND_URL: "https://staging.persoona.ir",
  TRUST_PROXY: "true",
  PAYMENT_SETTINGS_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
  ZARINPAL_SANDBOX: "true",
  PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir/api/payments/callback",
};

function loadConfig(overrides = {}) {
  const script = `import { config } from ${JSON.stringify(envModule)}; console.log(JSON.stringify({ nodeEnv: config.NODE_ENV, isStaging: config.IS_STAGING, sandbox: config.ZARINPAL_SANDBOX, origins: config.FRONTEND_ORIGINS }));`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...baseEnv, ...overrides },
  });
}

test("production keeps Zarinpal sandbox disabled by default", () => {
  const result = loadConfig({
    PORT: "5000",
    FRONTEND_ORIGINS: "https://persoona.ir",
    FRONTEND_URL: "https://persoona.ir",
    PAYMENT_CALLBACK_URL: "https://persoona.ir/api/payments/callback",
    ZARINPAL_SANDBOX: "false",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    nodeEnv: "production",
    isStaging: false,
    sandbox: false,
    origins: ["https://persoona.ir"],
  });
});

test("production cannot use the dedicated Staging API port without explicit Staging mode", () => {
  const result = loadConfig({
    PORT: "5001",
    FRONTEND_ORIGINS: "https://persoona.ir",
    FRONTEND_URL: "https://persoona.ir",
    PAYMENT_CALLBACK_URL: "https://persoona.ir/api/payments/callback",
    ZARINPAL_SANDBOX: "false",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PORT=5001 is reserved for isolated Staging/);
});

test("production rejects sandbox unless explicit Staging mode is enabled", () => {
  const result = loadConfig({ ZARINPAL_SANDBOX: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ZARINPAL_SANDBOX must be disabled in production/);
});

test("isolated Staging may explicitly enable the payment sandbox on dedicated Persoona hosts", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    nodeEnv: "production",
    isStaging: true,
    sandbox: true,
    origins: ["https://staging.persoona.ir"],
  });
});

test("Staging cannot run with a non-production NODE_ENV", () => {
  const result = loadConfig({
    NODE_ENV: "test",
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /STAGING_ENVIRONMENT may be enabled only with NODE_ENV=production/);
});

test("Staging requires the exact API callback hostname", () => {
  for (const url of [
    "https://persoona.ir/api/payments/callback",
    "https://www.persoona.ir/api/payments/callback",
    "https://admin.persoona.ir/api/payments/callback",
    "https://staging.persoona.ir/api/payments/callback",
    "https://other.example.test/api/payments/callback",
  ]) {
    const result = loadConfig({
      STAGING_ENVIRONMENT: "true",
      ZARINPAL_SANDBOX: "true",
      PAYMENT_CALLBACK_URL: url,
    });
    assert.notEqual(result.status, 0, url);
    assert.match(result.stderr, /Staging PAYMENT_CALLBACK_URL must be the exact HTTPS callback/);
  }
});

test("Staging requires the exact frontend origin", () => {
  for (const origin of [
    "https://persoona.ir",
    "https://www.persoona.ir",
    "https://admin.persoona.ir",
    "https://staging-api.persoona.ir",
    "https://other.example.test",
  ]) {
    const result = loadConfig({
      STAGING_ENVIRONMENT: "true",
      FRONTEND_ORIGINS: origin,
      FRONTEND_URL: origin,
    });
    assert.notEqual(result.status, 0, origin);
    assert.match(result.stderr, /Staging FRONTEND_ORIGINS must contain only/);
  }
});

test("Staging requires the dedicated frontend redirect origin", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    FRONTEND_URL: "https://other.persoona.ir",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FRONTEND_URL must be included in FRONTEND_ORIGINS/);
});

test("Staging rejects the known Production database name", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/persoona",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging DATABASE_URL must point to the dedicated persoona_staging database/);
});

test("Staging rejects any database other than the dedicated staging database", () => {
  const result = loadConfig({ STAGING_ENVIRONMENT: "true", DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/other_db" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /dedicated persoona_staging database/);
});

test("Staging requires the exact backend callback path and no query string", () => {
  for (const url of [
    "https://staging-api.persoona.ir/other",
    "https://staging-api.persoona.ir/api/payments/callback?redirect=https://persoona.ir",
  ]) {
    const result = loadConfig({ STAGING_ENVIRONMENT: "true", PAYMENT_CALLBACK_URL: url });
    assert.notEqual(result.status, 0, url);
    assert.match(result.stderr, /exact HTTPS callback/);
  }
});

test("Staging requires sandbox mode and keeps live payments disabled", () => {
  const sandboxOff = loadConfig({ STAGING_ENVIRONMENT: "true", ZARINPAL_SANDBOX: "false" });
  assert.notEqual(sandboxOff.status, 0);
  assert.match(sandboxOff.stderr, /ZARINPAL_SANDBOX=true is required/);
  const liveOn = loadConfig({ STAGING_ENVIRONMENT: "true", ZARINPAL_LIVE_PAYMENTS_ALLOWED: "true" });
  assert.notEqual(liveOn.status, 0);
  assert.match(liveOn.stderr, /must remain false in Staging/);
});

test("Staging requires a separate valid 32-byte encryption key", () => {
  const result = loadConfig({ STAGING_ENVIRONMENT: "true", PAYMENT_SETTINGS_ENCRYPTION_KEY: "not-a-valid-key" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /valid 32-byte base64/);
});

test("Staging requires its dedicated backend port and trusted proxy", () => {
  const wrongPort = loadConfig({ STAGING_ENVIRONMENT: "true", PORT: "5000" });
  assert.notEqual(wrongPort.status, 0);
  assert.match(wrongPort.stderr, /PORT must be 5001/);
  const noProxy = loadConfig({ STAGING_ENVIRONMENT: "true", TRUST_PROXY: "false" });
  assert.notEqual(noProxy.status, 0);
  assert.match(noProxy.stderr, /TRUST_PROXY=true is required/);
});

test("Staging requires a payment callback URL", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    PAYMENT_CALLBACK_URL: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PAYMENT_CALLBACK_URL is required in Staging/);
});

test("Staging normalizes a trailing DNS dot for its exact approved hosts", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
    PAYMENT_CALLBACK_URL: "https://staging-api.persoona.ir./api/payments/callback",
    FRONTEND_ORIGINS: "https://staging.persoona.ir.",
    FRONTEND_URL: "https://staging.persoona.ir.",
  });
  assert.equal(result.status, 0, result.stderr);
});
