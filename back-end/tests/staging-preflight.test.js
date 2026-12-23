import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseStagingOrigin,
  validateStagingOrigins,
} from "../../.github/scripts/staging-preflight.mjs";

test("accepts and canonicalizes a separate HTTPS Staging origin", () => {
  assert.equal(
    parseStagingOrigin("https://staging.example.test."),
    "https://staging.example.test",
  );
});

test("accepts the exact dedicated Persoona frontend and API Staging hosts", () => {
  assert.deepEqual(
    validateStagingOrigins("https://staging.persoona.ir", "https://staging-api.persoona.ir"),
    {
      frontend: "https://staging.persoona.ir",
      backend: "https://staging-api.persoona.ir",
    },
  );
});

test("rejects the Production apex domain", () => {
  assert.throws(() => parseStagingOrigin("https://persoona.ir"), /approved dedicated/);
});

test("rejects every Persoona subdomain except the exact role-specific Staging host", () => {
  assert.throws(() => parseStagingOrigin("https://www.persoona.ir", "frontend_url", "staging.persoona.ir"), /approved dedicated/);
  assert.throws(() => parseStagingOrigin("https://admin.persoona.ir", "frontend_url", "staging.persoona.ir"), /approved dedicated/);
  assert.throws(() => parseStagingOrigin("https://staging-api.persoona.ir", "frontend_url", "staging.persoona.ir"), /approved dedicated/);
  assert.throws(() => parseStagingOrigin("https://staging.persoona.ir", "backend_url", "staging-api.persoona.ir"), /approved dedicated/);
});

test("rejects Persoona Staging hosts with a trailing DNS dot unless canonicalized to the exact role", () => {
  assert.equal(
    parseStagingOrigin("https://staging.persoona.ir.", "frontend_url", "staging.persoona.ir"),
    "https://staging.persoona.ir",
  );
  assert.equal(
    parseStagingOrigin("https://staging-api.persoona.ir.", "backend_url", "staging-api.persoona.ir"),
    "https://staging-api.persoona.ir",
  );
});

test("rejects non-HTTPS URLs and non-origin URL components", () => {
  for (const value of [
    "http://staging.example.test",
    "https://user:pass@staging.example.test",
    "https://staging.example.test/path",
    "https://staging.example.test/?query=1",
    "https://staging.example.test/#fragment",
  ]) {
    assert.throws(() => parseStagingOrigin(value));
  }
});

test("rejects localhost, IPv4 loopback, IPv6 loopback, and unspecified IPv4", () => {
  for (const value of [
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://0.0.0.0",
  ]) {
    assert.throws(() => parseStagingOrigin(value), /remotely reachable/);
  }
});

test("requires distinct frontend and backend origins after canonicalization", () => {
  assert.throws(
    () => validateStagingOrigins("https://stage.example.test", "https://stage.example.test."),
    /must be separate/,
  );
  assert.deepEqual(
    validateStagingOrigins("https://shop.example.test", "https://api.example.test"),
    {
      frontend: "https://shop.example.test",
      backend: "https://api.example.test",
    },
  );
});

test("does not allow mixing a Persoona Staging host with an unrelated API domain", () => {
  assert.throws(
    () => validateStagingOrigins("https://staging.persoona.ir", "https://api.example.test"),
    /must use both dedicated hosts/,
  );
});
