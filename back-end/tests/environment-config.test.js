import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const envModule = new URL("../src/config/env.js", import.meta.url).href;
const baseEnv = {
  NODE_ENV: "production",
  JWT_SECRET: "test-only-secret-that-is-long-enough-for-validation",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/persoona_test",
  FRONTEND_ORIGINS: "https://staging.persoona-staging.ir",
  FRONTEND_URL: "https://staging.persoona-staging.ir",
  TRUST_PROXY: "true",
  ZARINPAL_SANDBOX: "false",
  PAYMENT_CALLBACK_URL: "https://api.persoona-staging.ir/api/payments/callback",
};

function loadConfig(overrides = {}) {
  const script = `import { config } from ${JSON.stringify(envModule)}; console.log(JSON.stringify({ nodeEnv: config.NODE_ENV, isStaging: config.IS_STAGING, sandbox: config.ZARINPAL_SANDBOX, origins: config.FRONTEND_ORIGINS }));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...baseEnv, ...overrides },
  });
  return result;
}

test("production keeps Zarinpal sandbox disabled by default", () => {
  const result = loadConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    nodeEnv: "production",
    isStaging: false,
    sandbox: false,
    origins: ["https://staging.persoona-staging.ir"],
  });
});

test("production rejects sandbox unless explicit Staging mode is enabled", () => {
  const result = loadConfig({ ZARINPAL_SANDBOX: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ZARINPAL_SANDBOX must be disabled in production/);
});

test("isolated Staging may explicitly enable the payment sandbox", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    nodeEnv: "production",
    isStaging: true,
    sandbox: true,
    origins: ["https://staging.persoona-staging.ir"],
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

test("Staging rejects a Production callback host", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
    PAYMENT_CALLBACK_URL: "https://persoona.ir/api/payments/callback",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging PAYMENT_CALLBACK_URL must not target the Production/);
});

test("Staging rejects a Production frontend origin", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
    FRONTEND_ORIGINS: "https://www.persoona.ir",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging FRONTEND_ORIGINS must not include the Production/);
});

test("Staging rejects a Production subdomain callback host", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    ZARINPAL_SANDBOX: "true",
    PAYMENT_CALLBACK_URL: "https://admin.persoona.ir/api/payments/callback",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging PAYMENT_CALLBACK_URL must not target the Production/);
});

test("Staging requires a validated frontend redirect origin", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    FRONTEND_URL: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FRONTEND_URL is required in Staging/);
});

test("Staging rejects a frontend redirect origin outside the allowlist", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    FRONTEND_URL: "https://other.persoona-staging.ir",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FRONTEND_URL must be included in FRONTEND_ORIGINS/);
});

test("Staging rejects a Production frontend redirect host", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    FRONTEND_ORIGINS: "https://persoona.ir",
    FRONTEND_URL: "https://persoona.ir",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging FRONTEND_ORIGINS must not include the Production/);
});

test("Staging rejects the known Production database name", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/persoona",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging DATABASE_URL must not point to the Production persoona database/);
});

test("Staging requires a payment callback origin", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    PAYMENT_CALLBACK_URL: "",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PAYMENT_CALLBACK_URL is required in Staging/);
});

test("Staging rejects a Production callback host with a trailing DNS dot", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    PAYMENT_CALLBACK_URL: "https://persoona.ir./api/payments/callback",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging PAYMENT_CALLBACK_URL must not target the Production/);
});

test("Staging rejects a Production frontend origin with a trailing DNS dot", () => {
  const result = loadConfig({
    STAGING_ENVIRONMENT: "true",
    FRONTEND_ORIGINS: "https://www.persoona.ir.",
    FRONTEND_URL: "https://www.persoona.ir.",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Staging FRONTEND_ORIGINS must not include the Production/);
});
