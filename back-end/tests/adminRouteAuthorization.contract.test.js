import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const routeSource = (name) =>
  readFileSync(
    fileURLToPath(new URL(`../src/routes/${name}`, import.meta.url)),
    "utf8",
  );
const controllerSource = () =>
  readFileSync(
    fileURLToPath(new URL("../src/controllers/adminNotification.controller.js", import.meta.url)),
    "utf8",
  );

const has = (source, expression) => assert.match(source, expression);

test("payment monitoring router is protected by authentication, admin role, and reconciliation permission", () => {
  const source = routeSource("adminPaymentMonitoring.routes.js");
  has(source, /router\.use\(requireAuth,\s*requireAdminAccess,\s*requirePermission\("RECONCILE_PAYMENTS"\)\)/);
  has(source, /router\.post\("\/monitor\/stale",\s*scanStalePaymentsController\)/);
});

test("payment reconciliation queue and mutations require financial permission", () => {
  const source = routeSource("adminOrder.routes.js");
  has(source, /router\.use\(requireAuth,\s*requireAdminAccess\)/);
  has(source, /router\.get\("\/payment-reconciliation",\s*requirePermission\("RECONCILE_PAYMENTS"\)/);
  has(source, /router\.post\("\/payment-reconciliation\/:paymentId\/verify",\s*requirePermission\("RECONCILE_PAYMENTS"\)/);
  has(source, /router\.post\("\/payment-reconciliation\/:paymentId\/expire-unsent",\s*requirePermission\("RECONCILE_PAYMENTS"\)/);
  has(source, /router\.get\("\/",\s*requirePermission\("VIEW_ORDERS"\)/);
});

test("shared notification inbox permits either order or payment operators", () => {
  const source = routeSource("adminNotification.routes.js");
  has(source, /router\.use\([\s\S]*requireAuth[\s\S]*requireAdminAccess[\s\S]*requireAnyPermission\(\["VIEW_ORDERS",\s*"MANAGE_ORDERS",\s*"RECONCILE_PAYMENTS"\]\)/);
  has(source, /router\.get\("\/",\s*getAdminNotificationsController\)/);
  has(source, /router\.post\("\/read-all",\s*markAllAdminNotificationsReadController\)/);
  has(source, /router\.patch\("\/:id\/read",\s*markAdminNotificationReadController\)/);
  const controller = controllerSource();
  has(controller, /permissions:\s*getNotificationPermissions\(req\.user\)/);
  has(controller, /markAllAdminNotificationsRead\(\{\s*permissions:\s*getNotificationPermissions\(req\.user\)\s*,?\s*\}\s*\)/);
});

test("admin route files do not silently drop their shared authentication boundary", () => {
  const sources = [
    routeSource("adminPaymentMonitoring.routes.js"),
    routeSource("adminOrder.routes.js"),
    routeSource("adminNotification.routes.js"),
  ];
  for (const source of sources) {
    has(source, /requireAuth/);
    has(source, /requireAdminAccess/);
  }
});

test("customer payment endpoints require authentication and status lookup enforces order ownership in SQL predicate", async () => {
  const paymentRoutes = routeSource("payment.routes.js");
  const paymentStatusService = readFileSync(
    fileURLToPath(new URL("../src/services/paymentStatus.service.js", import.meta.url)),
    "utf8",
  );
  has(paymentRoutes, /router\.post\("\/start",\s*limitPaymentStart,\s*requireAuth,\s*startPaymentController\)/);
  has(paymentRoutes, /router\.get\("\/orders\/:orderId\/status",\s*limitPaymentStatus,\s*requireAuth,\s*getPaymentStatusController\)/);
  has(paymentStatusService, /where:\s*\{\s*id:\s*orderId,\s*userId,/);
});


test("shipping changes persist audit and admin notification in the same transaction", () => {
  const service = readFileSync(
    fileURLToPath(new URL("../src/services/adminOrder.service.js", import.meta.url)),
    "utf8",
  );
  has(service, /const shippingAudit = await tx\.adminAuditLog\.create\([\s\S]*?action: "ORDER_SHIPPING_UPDATED"[\s\S]*?select: \{ id: true \}/);
  has(service, /eventKey: `order:\\$\{id\}:shipping:audit:\\$\{shippingAudit\.id\}`/);
  has(service, /type: "ORDER_SHIPPING_UPDATED"/);
  has(service, /await createAdminNotification\(tx, \{[\s\S]*?orderId: id,[\s\S]*?\}\);[\s\S]*?return tx\.order\.findUnique/);
});
