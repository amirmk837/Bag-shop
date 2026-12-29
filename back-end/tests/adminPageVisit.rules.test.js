import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAdminPagePath } from "../src/utils/adminPageVisit.rules.js";

test("accepts known static admin routes and strips query strings", () => {
  assert.equal(normalizeAdminPagePath("/admin"), "/admin");
  assert.equal(normalizeAdminPagePath("/admin/administrators"), "/admin/administrators");
  assert.equal(normalizeAdminPagePath("/admin/bank-transfers?status=PENDING"), "/admin/bank-transfers");
});

test("normalizes dynamic routes without persisting identifiers", () => {
  assert.equal(normalizeAdminPagePath("/admin/products/BAG-123/edit"), "/admin/products/:productCode/edit");
  assert.equal(normalizeAdminPagePath("/admin/categories/travel-bags"), "/admin/categories/:slug");
});

test("rejects customer routes, unknown admin routes, and unsafe paths", () => {
  for (const value of [
    "/account",
    "//admin",
    "/admin/login",
    "/admin/users/123?phone=secret",
    "/admin/orders/123",
    "/admin/" + "x".repeat(500),
    null,
    42,
  ]) {
    assert.equal(normalizeAdminPagePath(value), null);
  }
});
