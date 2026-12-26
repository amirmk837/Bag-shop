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

integrationTest("scheduled stale payment scan skips when another worker owns the advisory lock", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { scanStalePayments } = await import("../src/services/adminPaymentMonitoring.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(731904261)`;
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
