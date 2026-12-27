import test from "node:test";
import assert from "node:assert/strict";
import { parseStagingOrigin, validateStagingOrigins } from "./staging-preflight.mjs";

test("accepts only the two dedicated Persoona Staging HTTPS origins", () => {
  assert.deepEqual(
    validateStagingOrigins(
      "https://staging.persoona.ir",
      "https://staging-api.persoona.ir",
    ),
    {
      frontend: "https://staging.persoona.ir",
      backend: "https://staging-api.persoona.ir",
    },
  );
});

test("normalizes a trailing DNS dot without widening the host allowlist", () => {
  assert.equal(
    parseStagingOrigin("https://staging.persoona.ir.", "frontend_url", "staging.persoona.ir"),
    "https://staging.persoona.ir",
  );
});

test("rejects production, sibling, external, and local hosts", () => {
  for (const value of [
    "https://persoona.ir",
    "https://www.persoona.ir",
    "https://admin.persoona.ir",
    "https://evil.persoona.ir",
    "https://example.com",
    "https://127.0.0.1",
    "https://localhost",
  ]) {
    assert.throws(
      () => parseStagingOrigin(value, "frontend_url", "staging.persoona.ir"),
      undefined,
      value,
    );
  }
});

test("rejects non-HTTPS, non-default ports, credentials, paths, queries, and fragments", () => {
  for (const value of [
    "http://staging.persoona.ir",
    "https://staging.persoona.ir:8443",
    "https://user:secret@staging.persoona.ir",
    "https://staging.persoona.ir/admin",
    "https://staging.persoona.ir/?debug=1",
    "https://staging.persoona.ir/#fragment",
  ]) {
    assert.throws(
      () => parseStagingOrigin(value, "frontend_url", "staging.persoona.ir"),
      undefined,
      value,
    );
  }
});

test("rejects missing origins and incorrect frontend/backend host pairing", () => {
  assert.throws(() => validateStagingOrigins("", "https://staging-api.persoona.ir"));
  assert.throws(() => validateStagingOrigins("https://staging-api.persoona.ir", "https://staging.persoona.ir"));
});
