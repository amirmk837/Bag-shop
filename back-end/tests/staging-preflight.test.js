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

test("rejects the Production apex domain", () => {
  assert.throws(() => parseStagingOrigin("https://persoona.ir"), /Production domain/);
});

test("rejects Production subdomains, including a trailing DNS dot", () => {
  assert.throws(() => parseStagingOrigin("https://api.persoona.ir."), /Production domain/);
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
