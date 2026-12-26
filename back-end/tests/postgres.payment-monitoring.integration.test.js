import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

integrationTest("stale payment monitoring is observational and emits one notification per stale state", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { scanStalePayments } = await import("../src/services/adminPaymentMonitoring.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let orderId;
  let paymentId;
  const authority = `monitor_${randomUUID()}`;

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 46000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 460000,
        authority,
        merchantIdSnapshot: "integration-monitor-merchant",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const staleAt = new Date(Date.now() - 45 * 60 * 1000);
    await prisma.payment.update({
      where: { id: paymentId },
      data: { updatedAt: staleAt },
    });

    const first = await scanStalePayments({ now: new Date() });
    const second = await scanStalePayments({ now: new Date() });

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({
        where: { eventKey: `payment:${paymentId}:stale:REQUESTED` },
      }),
    ]);

    assert.equal(first.stateChanged, false);
    assert.equal(first.staleCount, 1);
    assert.equal(first.newlyNotifiedCount, 1);
    assert.equal(second.staleCount, 1);
    assert.equal(second.newlyNotifiedCount, 0);
    assert.equal(notificationCount, 1);
    assert.equal(storedPayment.status, "REQUESTED");
    assert.equal(storedPayment.authority, authority);
    assert.equal(storedOrder.status, "PENDING");
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});

integrationTest("stale payment scan crosses batch boundaries without skipping records", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { scanStalePayments } = await import("../src/services/adminPaymentMonitoring.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const token = randomUUID();
  const orderIds = [];
  const paymentIds = [];

  try {
    const orders = await Promise.all(
      Array.from({ length: 205 }, () =>
        prisma.order.create({
          data: { totalAmount: 1000n, status: "PENDING" },
          select: { id: true },
        }),
      ),
    );
    orderIds.push(...orders.map((order) => order.id));
    const staleAt = new Date(Date.now() - 45 * 60 * 1000);
    const payments = await prisma.payment.createMany({
      data: orders.map((order, index) => ({
        orderId: order.id,
        provider: "ZARINPAL",
        status: "CREATED",
        amountRial: 10000,
        authority: null,
        merchantIdSnapshot: "integration-batch-merchant",
        createdAt: staleAt,
        updatedAt: staleAt,
        // A unique authority is not required for CREATED payments; event keys use payment IDs.
      })),
    });
    assert.equal(payments.count, 205);

    const storedPayments = await prisma.payment.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true },
    });
    paymentIds.push(...storedPayments.map((payment) => payment.id));

    const result = await scanStalePayments({ now: new Date() });
    const notified = await prisma.adminNotification.count({
      where: { paymentId: { in: paymentIds }, type: "PAYMENT_STALE" },
    });

    assert.equal(paymentIds.length, 205);
    assert.equal(notified, 205, "every stale payment across multiple batches must be notified");
    assert.equal(result.stateChanged, false);
  } finally {
    if (paymentIds.length) {
      await prisma.adminNotification.deleteMany({ where: { paymentId: { in: paymentIds } } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } }).catch(() => {});
    }
    if (orderIds.length) await prisma.order.deleteMany({ where: { id: { in: orderIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("scheduled stale payment scan skips when another worker owns the advisory lock", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { scanStalePayments } = await import("../src/services/adminPaymentMonitoring.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockRows = await tx.$queryRaw`SELECT TRUE AS acquired FROM pg_advisory_xact_lock(731904261)`;
      assert.equal(lockRows[0]?.acquired, true);
      return scanStalePayments({ scheduled: true, now: new Date() });
    });

    assert.equal(result.skipped, true);
    assert.equal(result.reason, "another_scan_is_running");
    assert.equal(result.scannedCount, 0);
    assert.equal(result.newlyNotifiedCount, 0);
    assert.equal(result.stateChanged, false);
  } finally {
    await prisma.$disconnect();
  }
});


integrationTest("payment reconciliation queue exposes safe hints without leaking gateway authorities", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { getPaymentReconciliationQueue } = await import("../src/services/adminOrder.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let orderId;
  const paymentIds = [];

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 92000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const oldUnsent = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "CREATED",
        amountRial: 920000,
        authority: null,
        merchantIdSnapshot: "integration-queue-merchant",
        createdAt: new Date(Date.now() - 25 * 60 * 1000),
      },
      select: { id: true },
    });
    paymentIds.push(oldUnsent.id);

    const sentToGateway = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 920000,
        authority: `queue_${randomUUID()}`,
        merchantIdSnapshot: "integration-queue-merchant",
      },
      select: { id: true },
    });
    paymentIds.push(sentToGateway.id);

    const result = await getPaymentReconciliationQueue({ page: 1, pageSize: 100 });
    const entries = result.items.filter((item) => paymentIds.includes(item.id));
    assert.equal(entries.length, 2);

    const unsentEntry = entries.find((item) => item.id === oldUnsent.id);
    const requestedEntry = entries.find((item) => item.id === sentToGateway.id);
    assert.equal(unsentEntry.reconciliationHint, "NOT_SENT_TO_GATEWAY_YET");
    assert.equal(unsentEntry.canExpireUnsent, true);
    assert.equal(unsentEntry.hasAuthority, false);
    assert.equal(requestedEntry.reconciliationHint, "AWAITING_CALLBACK_OR_VERIFICATION");
    assert.equal(requestedEntry.canExpireUnsent, false);
    assert.equal(requestedEntry.hasAuthority, true);
    assert.equal(Object.hasOwn(unsentEntry, "authority"), false);
    assert.equal(Object.hasOwn(requestedEntry, "authority"), false);
  } finally {
    if (paymentIds.length) {
      await prisma.adminNotification.deleteMany({ where: { paymentId: { in: paymentIds } } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("notification inbox enforces order and payment permissions in PostgreSQL", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const {
    getAdminNotifications,
    markAdminNotificationRead,
  } = await import("../src/services/adminNotification.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const token = randomUUID();
  const eventKeys = [`integration:${token}:order`, `integration:${token}:payment`];

  try {
    await prisma.adminNotification.createMany({
      data: [
        {
          eventKey: eventKeys[0], type: "ORDER_CREATED",
          title: "Integration order notification", message: "Order permission scope check",
        },
        {
          eventKey: eventKeys[1], type: "PAYMENT_FAILED",
          title: "Integration payment notification", message: "Payment permission scope check",
        },
      ],
    });

    const [orderNotification, paymentNotification] = await Promise.all(
      eventKeys.map((eventKey) => prisma.adminNotification.findUnique({ where: { eventKey } })),
    );
    const [orderOnly, paymentOnly, noAccess, superAdmin] = await Promise.all([
      getAdminNotifications({ permissions: ["MANAGE_ORDERS"] }),
      getAdminNotifications({ permissions: ["RECONCILE_PAYMENTS"] }),
      getAdminNotifications({ permissions: [] }),
      getAdminNotifications({ permissions: null }),
    ]);

    assert.equal(orderOnly.items.some((item) => item.id === orderNotification.id), true);
    assert.equal(orderOnly.items.some((item) => item.id === paymentNotification.id), false);
    assert.equal(paymentOnly.items.some((item) => item.id === paymentNotification.id), true);
    assert.equal(paymentOnly.items.some((item) => item.id === orderNotification.id), false);
    assert.equal(noAccess.items.some((item) => [orderNotification.id, paymentNotification.id].includes(item.id)), false);
    assert.equal(superAdmin.items.some((item) => item.id === orderNotification.id), true);
    assert.equal(superAdmin.items.some((item) => item.id === paymentNotification.id), true);

    await assert.rejects(
      markAdminNotificationRead(paymentNotification.id, { permissions: ["MANAGE_ORDERS"] }),
      (error) => error.status === 403,
    );
    const marked = await markAdminNotificationRead(orderNotification.id, { permissions: ["MANAGE_ORDERS"] });
    assert.deepEqual(marked, { id: orderNotification.id, changed: true });
    const [storedOrder, storedPayment] = await Promise.all([
      prisma.adminNotification.findUnique({ where: { id: orderNotification.id } }),
      prisma.adminNotification.findUnique({ where: { id: paymentNotification.id } }),
    ]);
    assert.ok(storedOrder.readAt instanceof Date);
    assert.equal(storedPayment.readAt, null);
  } finally {
    await prisma.adminNotification.deleteMany({ where: { eventKey: { in: eventKeys } } }).catch(() => {});
    await prisma.$disconnect();
  }
});
