import assert from "node:assert/strict";
import test from "node:test";
import { assertCustomerAccountMutation, buildUserSearchPattern } from "../src/utils/userQuery.rules.js";

test("trims customer search and wraps it for partial matching", () => {
  assert.equal(buildUserSearchPattern("  Amir  "), "%Amir%");
});

test("treats SQL LIKE wildcard characters as literal input", () => {
  assert.equal(buildUserSearchPattern("%_\\admin"), "%\\%\\_\\\\admin%");
});

test("bounds customer search input to 100 characters", () => {
  assert.equal(buildUserSearchPattern("x".repeat(150)), `%${"x".repeat(100)}%`);
});

test("customer endpoint cannot promote a customer to an admin role", () => {
  assert.throws(() => assertCustomerAccountMutation({ role: "ADMIN" }), /مدیریت مدیران/);
  assert.throws(() => assertCustomerAccountMutation({ role: "ADMIN_STAFF" }), /مدیریت مدیران/);
});

test("customer endpoint cannot grant admin permissions", () => {
  assert.throws(() => assertCustomerAccountMutation({ permissions: ["MANAGE_PRODUCTS"] }), /مجوزهای مدیریتی/);
  assert.doesNotThrow(() => assertCustomerAccountMutation({ role: "USER", permissions: [] }));
  assert.doesNotThrow(() => assertCustomerAccountMutation({ isActive: false }));
});
