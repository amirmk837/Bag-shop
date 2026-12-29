import assert from "node:assert/strict";
import test from "node:test";
import { validateTrackingUrl } from "../src/validators/trackingUrl.validator.js";

test("accepts HTTPS carrier URLs with a tracking-code placeholder", () => {
  assert.equal(
    validateTrackingUrl("https://carrier.example/track/{trackingCode}"),
    "https://carrier.example/track/{trackingCode}",
  );
});

test("accepts an HTTPS carrier landing page", () => {
  assert.equal(validateTrackingUrl("https://carrier.example/tracking"), "https://carrier.example/tracking");
});

test("treats an empty tracking URL as not configured", () => {
  assert.equal(validateTrackingUrl(""), null);
  assert.equal(validateTrackingUrl(null), null);
});

test("rejects non-HTTPS protocols", () => {
  for (const value of ["http://carrier.example/track", "javascript:alert(1)", "data:text/html,test"]) {
    assert.throws(() => validateTrackingUrl(value), { status: 400 });
  }
});

test("rejects malformed URLs and embedded credentials", () => {
  for (const value of ["not-a-url", "https://user:pass@carrier.example/track"]) {
    assert.throws(() => validateTrackingUrl(value), { status: 400 });
  }
});

test("rejects values longer than the database column limit", () => {
  assert.throws(() => validateTrackingUrl("https://example.com/" + "a".repeat(2048)), { status: 400 });
});
