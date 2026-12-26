import assert from "node:assert/strict";
import test from "node:test";
import {
  requireAdminAccess,
  requireAnyPermission,
  requirePermission,
  requireSuperAdmin,
} from "../src/middlewares/authorization.middleware.js";

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const run = (middleware, user) => {
  const response = createResponse();
  let nextCalled = false;
  middleware({ user }, response, () => { nextCalled = true; });
  return { response, nextCalled };
};

test("ADMIN superadmin bypasses granular permission checks", () => {
  const result = run(requirePermission("MANAGE_PRODUCTS"), {
    role: "ADMIN",
    permissions: [],
  });
  assert.equal(result.nextCalled, true);
  assert.equal(result.response.statusCode, 200);
});

test("ADMIN_STAFF is allowed only with the requested permission", () => {
  const allowed = run(requirePermission("MANAGE_PRODUCTS"), {
    role: "ADMIN_STAFF",
    permissions: ["MANAGE_PRODUCTS"],
  });
  const denied = run(requirePermission("MANAGE_PRODUCTS"), {
    role: "ADMIN_STAFF",
    permissions: ["VIEW_ORDERS"],
  });
  assert.equal(allowed.nextCalled, true);
  assert.equal(denied.nextCalled, false);
  assert.equal(denied.response.statusCode, 403);
});

test("USER is denied even when a permission is incorrectly assigned", () => {
  const result = run(requirePermission("MANAGE_PRODUCTS"), {
    role: "USER",
    permissions: ["MANAGE_PRODUCTS"],
  });
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.statusCode, 403);
});

test("missing user receives 401", () => {
  const result = run(requirePermission("MANAGE_PRODUCTS"), undefined);
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.statusCode, 401);
});

test("admin access allows both admin roles but not customers", () => {
  assert.equal(run(requireAdminAccess, { role: "ADMIN" }).nextCalled, true);
  assert.equal(run(requireAdminAccess, { role: "ADMIN_STAFF" }).nextCalled, true);
  const customer = run(requireAdminAccess, { role: "USER" });
  assert.equal(customer.nextCalled, false);
  assert.equal(customer.response.statusCode, 403);
});

test("superadmin-only middleware rejects restricted admins", () => {
  assert.equal(run(requireSuperAdmin, { role: "ADMIN" }).nextCalled, true);
  const staff = run(requireSuperAdmin, { role: "ADMIN_STAFF" });
  assert.equal(staff.nextCalled, false);
  assert.equal(staff.response.statusCode, 403);
});

test("payment reconciliation permission is independent from order viewing", () => {
  const reconciler = run(requirePermission("RECONCILE_PAYMENTS"), {
    role: "ADMIN_STAFF",
    permissions: ["RECONCILE_PAYMENTS"],
  });
  const orderViewer = run(requirePermission("RECONCILE_PAYMENTS"), {
    role: "ADMIN_STAFF",
    permissions: ["VIEW_ORDERS"],
  });
  assert.equal(reconciler.nextCalled, true);
  assert.equal(orderViewer.nextCalled, false);
  assert.equal(orderViewer.response.statusCode, 403);
});

test("viewing orders does not grant payment reconciliation capability", () => {
  const result = run(requirePermission("VIEW_ORDERS"), {
    role: "ADMIN_STAFF",
    permissions: ["RECONCILE_PAYMENTS"],
  });
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.statusCode, 403);
});

test("customer-supplied payment permissions never grant reconciliation access", () => {
  const result = run(requirePermission("RECONCILE_PAYMENTS"), {
    role: "USER",
    permissions: ["RECONCILE_PAYMENTS"],
  });
  assert.equal(result.nextCalled, false);
  assert.equal(result.response.statusCode, 403);
});

test("unknown permissions are rejected at middleware registration", () => {
  assert.throws(() => requirePermission("NOT_A_REAL_PERMISSION"), /Unknown admin permission/);
});

test("shared admin inbox allows either order viewers or payment reconcilers", () => {
  const inbox = requireAnyPermission(["VIEW_ORDERS", "RECONCILE_PAYMENTS"]);
  assert.equal(run(inbox, { role: "ADMIN", permissions: [] }).nextCalled, true);
  assert.equal(run(inbox, {
    role: "ADMIN_STAFF",
    permissions: ["VIEW_ORDERS"],
  }).nextCalled, true);
  assert.equal(run(inbox, {
    role: "ADMIN_STAFF",
    permissions: ["RECONCILE_PAYMENTS"],
  }).nextCalled, true);
  const unrelatedStaff = run(inbox, {
    role: "ADMIN_STAFF",
    permissions: ["MANAGE_PRODUCTS"],
  });
  assert.equal(unrelatedStaff.nextCalled, false);
  assert.equal(unrelatedStaff.response.statusCode, 403);
  const customer = run(inbox, {
    role: "USER",
    permissions: ["RECONCILE_PAYMENTS"],
  });
  assert.equal(customer.nextCalled, false);
  assert.equal(customer.response.statusCode, 403);
});

test("any-permission middleware rejects empty or unknown permission lists", () => {
  assert.throws(() => requireAnyPermission([]), /Unknown or empty/);
  assert.throws(() => requireAnyPermission(["VIEW_ORDERS", "INVALID"]), /Unknown or empty/);
});

test("complete payment and order permission matrix is enforced by role and permission", () => {
  const cases = [
    { role: "ADMIN", permissions: [], permission: "VIEW_ORDERS", allowed: true },
    { role: "ADMIN", permissions: [], permission: "RECONCILE_PAYMENTS", allowed: true },
    { role: "ADMIN_STAFF", permissions: ["VIEW_ORDERS"], permission: "VIEW_ORDERS", allowed: true },
    { role: "ADMIN_STAFF", permissions: ["VIEW_ORDERS"], permission: "RECONCILE_PAYMENTS", allowed: false },
    { role: "ADMIN_STAFF", permissions: ["RECONCILE_PAYMENTS"], permission: "RECONCILE_PAYMENTS", allowed: true },
    { role: "ADMIN_STAFF", permissions: ["RECONCILE_PAYMENTS"], permission: "VIEW_ORDERS", allowed: false },
    { role: "ADMIN_STAFF", permissions: [], permission: "VIEW_ORDERS", allowed: false },
    { role: "USER", permissions: ["VIEW_ORDERS", "RECONCILE_PAYMENTS"], permission: "VIEW_ORDERS", allowed: false },
    { role: "USER", permissions: ["VIEW_ORDERS", "RECONCILE_PAYMENTS"], permission: "RECONCILE_PAYMENTS", allowed: false },
  ];

  for (const item of cases) {
    const result = run(requirePermission(item.permission), {
      role: item.role,
      permissions: item.permissions,
    });
    assert.equal(
      result.nextCalled,
      item.allowed,
      `${item.role} with [${item.permissions.join(",")}] on ${item.permission}`,
    );
    if (!item.allowed) assert.equal(result.response.statusCode, 403);
  }
});
