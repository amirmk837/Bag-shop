import assert from "node:assert/strict";
import test from "node:test";
// The service imports the Prisma singleton, which validates server configuration at load time.
// Provide isolated test-only values before the dynamic import; no database connection is opened.
process.env.JWT_SECRET ??= "ci-only-test-secret-at-least-32-characters";
process.env.DATABASE_URL ??= "postgresql://ci:ci@127.0.0.1:5432/ci";
process.env.FRONTEND_ORIGINS ??= "http://localhost:5173";

const {
  createAdminNotification,
  getNotificationVisibilityWhere,
} = await import("../src/services/adminNotification.service.js");

const createTransaction = () => {
  const calls = [];
  return {
    calls,
    adminNotification: {
      async createMany(args) {
        calls.push(args);
        return { count: 1 };
      },
    },
  };
};

const validNotification = {
  eventKey: "payment:42:paid",
  type: "PAYMENT_PAID",
  title: "پرداخت با موفقیت تأیید شد",
  message: "پرداخت سفارش 42 تأیید شد.",
  orderId: 42,
  paymentId: 84,
  metadata: { referenceId: "123456" },
};

test("creates an idempotent notification using skipDuplicates", async () => {
  const tx = createTransaction();
  const result = await createAdminNotification(tx, validNotification);
  assert.deepEqual(result, { count: 1 });
  assert.equal(tx.calls.length, 1);
  assert.deepEqual(tx.calls[0], {
    data: [{
      eventKey: "payment:42:paid",
      type: "PAYMENT_PAID",
      title: "پرداخت با موفقیت تأیید شد",
      message: "پرداخت سفارش 42 تأیید شد.",
      orderId: 42,
      paymentId: 84,
      metadata: { referenceId: "123456" },
    }],
    skipDuplicates: true,
  });
});

test("normalizes event keys and optional relation ids", async () => {
  const tx = createTransaction();
  await createAdminNotification(tx, {
    ...validNotification,
    eventKey: "  order:42:created  ",
    orderId: null,
    paymentId: undefined,
    metadata: undefined,
  });
  assert.deepEqual(tx.calls[0].data[0], {
    eventKey: "order:42:created",
    type: "PAYMENT_PAID",
    title: "پرداخت با موفقیت تأیید شد",
    message: "پرداخت سفارش 42 تأیید شد.",
    orderId: null,
    paymentId: null,
    metadata: null,
  });
});

test("rejects malformed notification fields before database writes", async () => {
  const invalidCases = [
    { ...validNotification, eventKey: "" },
    { ...validNotification, eventKey: "x".repeat(181) },
    { ...validNotification, type: "payment-paid" },
    { ...validNotification, title: " " },
    { ...validNotification, title: "x".repeat(121) },
    { ...validNotification, message: "x".repeat(501) },
    { ...validNotification, orderId: 0 },
    { ...validNotification, paymentId: "not-an-id" },
  ];
  for (const notification of invalidCases) {
    const tx = createTransaction();
    await assert.rejects(createAdminNotification(tx, notification));
    assert.equal(tx.calls.length, 0);
  }
});

test("rejects a missing notification without touching the database", async () => {
  const tx = createTransaction();
  await assert.rejects(createAdminNotification(tx, null));
  assert.equal(tx.calls.length, 0);
});

test("order-only staff are scoped to order notifications in the database predicate", () => {
  assert.deepEqual(getNotificationVisibilityWhere(["VIEW_ORDERS"]), {
    OR: [{ type: { startsWith: "ORDER_" } }],
  });
});

test("order managers are scoped to order notifications even without view permission", () => {
  assert.deepEqual(getNotificationVisibilityWhere(["MANAGE_ORDERS"]), {
    OR: [{ type: { startsWith: "ORDER_" } }],
  });
});

test("overlapping order permissions produce one order visibility predicate", () => {
  assert.deepEqual(getNotificationVisibilityWhere(["VIEW_ORDERS", "MANAGE_ORDERS"]), {
    OR: [{ type: { startsWith: "ORDER_" } }],
  });
});

test("payment-only staff are scoped to payment notifications in the database predicate", () => {
  assert.deepEqual(getNotificationVisibilityWhere(["RECONCILE_PAYMENTS"]), {
    OR: [{ type: { startsWith: "PAYMENT_" } }],
  });
});

test("staff with both permissions and super-admins retain the complete notification inbox", () => {
  assert.deepEqual(getNotificationVisibilityWhere(["VIEW_ORDERS", "RECONCILE_PAYMENTS"]), {});
  assert.deepEqual(getNotificationVisibilityWhere(["MANAGE_ORDERS", "RECONCILE_PAYMENTS"]), {});
  assert.deepEqual(getNotificationVisibilityWhere(null), {});
});

test("staff without either visibility permission cannot query notifications", () => {
  assert.deepEqual(getNotificationVisibilityWhere([]), { id: -1 });
});
