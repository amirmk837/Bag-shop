import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { resolveSiteUploadPath, SITE_UPLOAD_DIRECTORY } from "../src/utils/siteUploadPath.js";

test("resolves valid legacy and UUID site upload filenames inside the site directory", () => {
  for (const url of [
    "/uploads/site/site-1798224818711-745727031.webp",
    "/uploads/site/site-123e4567-e89b-42d3-a456-426614174000.jpg",
  ]) {
    const resolved = resolveSiteUploadPath(url);
    assert.ok(resolved);
    assert.equal(path.dirname(resolved), SITE_UPLOAD_DIRECTORY);
  }
});

test("rejects traversal, encoded paths, nested paths and unrelated upload URLs", () => {
  for (const url of [
    "/uploads/site/../../.env",
    "/uploads/site/%2e%2e%2f.env",
    "/uploads/site/..\\..\\.env",
    "/uploads/site/nested/site-123.jpg",
    "/uploads/footer-trust/trust-123.jpg",
    "https://persoona.ir/uploads/site/site-123.jpg",
  ]) {
    assert.equal(resolveSiteUploadPath(url), null, url);
  }
});
