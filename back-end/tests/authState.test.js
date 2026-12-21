import assert from "node:assert/strict";
import test from "node:test";
import { arePermissionsEqual, hasAuthStateChanged } from "../src/utils/authState.js";

const currentState = {
  role: "ADMIN_STAFF",
  permissions: ["MANAGE_PRODUCTS", "VIEW_ORDERS"],
  isActive: true,
};

test("treats identical authorization state as unchanged", () => {
  assert.equal(hasAuthStateChanged(currentState, { ...currentState }), false);
});

test("permission order and duplicates do not create a false change", () => {
  assert.equal(
    arePermissionsEqual(["MANAGE_PRODUCTS", "VIEW_ORDERS"], ["VIEW_ORDERS", "MANAGE_PRODUCTS", "MANAGE_PRODUCTS"]),
    true,
  );
  assert.equal(
    hasAuthStateChanged(currentState, { ...currentState, permissions: ["VIEW_ORDERS", "MANAGE_PRODUCTS"] }),
    false,
  );
});

test("detects permission, role, and active-status changes", () => {
  assert.equal(hasAuthStateChanged(currentState, { ...currentState, permissions: ["MANAGE_PRODUCTS"] }), true);
  assert.equal(hasAuthStateChanged(currentState, { ...currentState, role: "USER" }), true);
  assert.equal(hasAuthStateChanged(currentState, { ...currentState, isActive: false }), true);
});
