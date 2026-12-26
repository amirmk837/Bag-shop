import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { createPaymentCallbackService } from "../src/services/paymentCallback.service.js";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

const createFixture = async (prisma, prefix) => {
  const authority = `${prefix}_${randomUUID()}`;
  const order = await prisma.order.create({
    data: { totalAmount: 125000n, status: "PENDING" },
    select: { id: true },
  });
  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      provider: "ZARINPAL",
      status: "REQUESTED",
      amountRial: 1250000,
      authority,
      merchantIdSnapshot: "integration-merchant",
    },
    select: { id: true, orderId: true, authority: true },
  });
  return { orderId: order.id, paymentId: payment.id, authority };
};

const cleanup = async (prisma, fixture) => {
  if (fixture?.paymentId) {
    await prisma.adminNotification.deleteMany({ where: { paymentId: fixture.paymentId } });
    await prisma.payment.deleteMany({ where: { id: fixture.paymentId } });
  }
  if (fixture?.orderId) await prisma.order.deleteMany({ where: { id: fixture.orderId } });
};

integrationTest("callback handler verifies, commits once, and treats duplicate callbacks idempotently", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let fixture;
  let verifyCalls = 0;
  try {
    fixture = await createFixture(prisma, "handler_success");
    const service = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async ({ merchantId, amountRial, authority }) => {
        verifyCalls += 1;
        assert.equal(merchantId, "integration-merchant");
        assert.equal(amountRial, 1250000);
        assert.equal(authority, fixture.authority);
        return { code: 100, refId: "handler-reference-1001" };
      },
    });

    const first = await service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });
    const duplicate = await service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });

    const [payment, order, notifications] = await Promise.all([
      prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
      prisma.order.findUnique({ where: { id: fixture.orderId } }),
      prisma.adminNotification.count({ where: { eventKey: `payment:${fixture.paymentId}:paid` } }),
    ]);

    assert.equal(first.status, "success");
    assert.equal(duplicate.status, "success");
    assert.equal(verifyCalls, 1, "already-paid duplicate must not call gateway again");
    assert.equal(payment.status, "PAID");
    assert.equal(payment.refId, "handler-reference-1001");
    assert.ok(payment.verifiedAt instanceof Date);
    assert.equal(order.status, "PAID");
    assert.equal(notifications, 1);
  } finally {
    await cleanup(prisma, fixture);
    await prisma.$disconnect();
  }
});


integrationTest("concurrent successful callbacks converge to one paid order and one notification", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let fixture;
  let verifyCalls = 0;
  let releaseVerifications;
  const verificationBarrier = new Promise((resolve) => {
    releaseVerifications = resolve;
  });
  let bothVerificationsStarted;
  const bothStarted = new Promise((resolve) => {
    bothVerificationsStarted = resolve;
  });

  try {
    fixture = await createFixture(prisma, "handler_concurrent");
    const service = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async () => {
        verifyCalls += 1;
        if (verifyCalls === 2) bothVerificationsStarted();
        await verificationBarrier;
        return { code: 100, refId: "concurrent-reference-2002" };
      },
    });

    const first = service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });
    const second = service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });

    await bothStarted;
    releaseVerifications();
    const results = await Promise.all([first, second]);

    const [payment, order, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
      prisma.order.findUnique({ where: { id: fixture.orderId } }),
      prisma.adminNotification.count({
        where: { eventKey: `payment:${fixture.paymentId}:paid` },
      }),
    ]);

    assert.equal(verifyCalls, 2, "both in-flight callbacks reached gateway verification");
    assert.equal(results.length, 2);
    assert.ok(results.every((result) => result.status === "success"));
    assert.equal(payment.status, "PAID");
    assert.equal(payment.refId, "concurrent-reference-2002");
    assert.equal(order.status, "PAID");
    assert.equal(notificationCount, 1, "concurrent callbacks must emit one event");
  } finally {
    releaseVerifications?.();
    await cleanup(prisma, fixture);
    await prisma.$disconnect();
  }
});


integrationTest("callback refuses to commit when the payment snapshot changes during gateway verification", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let fixture;
  let verificationStarted;
  const started = new Promise((resolve) => { verificationStarted = resolve; });
  let releaseVerification;
  const gate = new Promise((resolve) => { releaseVerification = resolve; });

  try {
    fixture = await createFixture(prisma, "handler_snapshot_race");
    const service = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async () => {
        verificationStarted();
        await gate;
        return { code: 100, refId: "snapshot-race-reference" };
      },
    });

    const callback = service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });
    await started;

    await prisma.payment.update({
      where: { id: fixture.paymentId },
      data: { amountRial: 1250001 },
    });
    releaseVerification();

    await assert.rejects(callback, (error) => error.status === 409);

    const [payment, order, notifications] = await Promise.all([
      prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
      prisma.order.findUnique({ where: { id: fixture.orderId } }),
      prisma.adminNotification.count({ where: { paymentId: fixture.paymentId } }),
    ]);
    assert.equal(payment.status, "REQUESTED");
    assert.equal(payment.amountRial, 1250001);
    assert.equal(order.status, "PENDING");
    assert.equal(notifications, 1, "verified gateway payment with a changed snapshot requires manual review");
  } finally {
    releaseVerification?.();
    await cleanup(prisma, fixture);
    await prisma.$disconnect();
  }
});


integrationTest("admin reconciliation racing a browser callback converges to one payment commit", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let fixture;
  let admin;
  let verifyCalls = 0;
  let releaseVerifications;
  const verificationBarrier = new Promise((resolve) => { releaseVerifications = resolve; });
  let bothVerificationsStarted;
  const bothStarted = new Promise((resolve) => { bothVerificationsStarted = resolve; });

  try {
    fixture = await createFixture(prisma, "handler_admin_race");
    admin = await prisma.user.create({
      data: {
        username: `payment_reconcile_${randomUUID()}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });

    const service = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async () => {
        verifyCalls += 1;
        if (verifyCalls === 2) bothVerificationsStarted();
        await verificationBarrier;
        return { code: 100, refId: "admin-race-reference-3003" };
      },
    });

    const browserCallback = service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "OK",
    });
    const adminReconciliation = service.reconcileRequestedPaymentById(
      fixture.paymentId,
      admin.id,
    );

    await bothStarted;
    releaseVerifications();
    const results = await Promise.all([browserCallback, adminReconciliation]);

    const [payment, order, notifications, audits] = await Promise.all([
      prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
      prisma.order.findUnique({ where: { id: fixture.orderId } }),
      prisma.adminNotification.count({
        where: { eventKey: `payment:${fixture.paymentId}:paid` },
      }),
      prisma.adminAuditLog.count({
        where: {
          action: "PAYMENT_RECONCILIATION",
          targetType: "PAYMENT",
          targetId: fixture.paymentId,
          adminId: admin.id,
        },
      }),
    ]);

    assert.equal(verifyCalls, 2);
    assert.ok(results.every((result) => result.status === "success"));
    assert.equal(payment.status, "PAID");
    assert.equal(payment.refId, "admin-race-reference-3003");
    assert.equal(order.status, "PAID");
    assert.equal(notifications, 1);
    assert.equal(audits, 1, "the winning admin reconciliation should create one audit record");
  } finally {
    releaseVerifications?.();
    if (fixture?.paymentId) {
      await prisma.adminAuditLog.deleteMany({ where: { targetId: fixture.paymentId, targetType: "PAYMENT" } });
    }
    await cleanup(prisma, fixture);
    if (admin?.id) await prisma.user.deleteMany({ where: { id: admin.id } });
    await prisma.$disconnect();
  }
});

integrationTest("unverified gateway response and gateway timeout never mutate payment or order", async (t) => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const fixtures = [];
  try {
    await t.test("non-success Verify response", async () => {
      const fixture = await createFixture(prisma, "handler_rejected");
      fixtures.push(fixture);
      const service = createPaymentCallbackService({
        prismaClient: prisma,
        verifyPayment: async () => ({ code: 101, refId: "" }),
      });

      await assert.rejects(
        service.handleZarinpalCallback({ authority: fixture.authority, callbackStatus: "OK" }),
        (error) => error.status === 409,
      );

      const [payment, order, notificationCount] = await Promise.all([
        prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
        prisma.order.findUnique({ where: { id: fixture.orderId } }),
        prisma.adminNotification.count({ where: { paymentId: fixture.paymentId } }),
      ]);
      assert.equal(payment.status, "REQUESTED");
      assert.equal(order.status, "PENDING");
      assert.equal(notificationCount, 1, "unresolved gateway verification must notify admins");
    });

    await t.test("gateway timeout or transport exception", async () => {
      const fixture = await createFixture(prisma, "handler_timeout");
      fixtures.push(fixture);
      const service = createPaymentCallbackService({
        prismaClient: prisma,
        verifyPayment: async () => { throw new Error("simulated gateway timeout"); },
      });

      await assert.rejects(
        service.handleZarinpalCallback({ authority: fixture.authority, callbackStatus: "OK" }),
        (error) => error.status === 503,
      );

      const [payment, order, notificationCount] = await Promise.all([
        prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
        prisma.order.findUnique({ where: { id: fixture.orderId } }),
        prisma.adminNotification.count({ where: { paymentId: fixture.paymentId } }),
      ]);
      assert.equal(payment.status, "REQUESTED");
      assert.equal(order.status, "PENDING");
      assert.equal(notificationCount, 1, "gateway timeout must create a reconciliation alert");
    });
  } finally {
    for (const fixture of fixtures) await cleanup(prisma, fixture);
    await prisma.$disconnect();
  }
});

integrationTest("non-OK browser callback only records a deduplicated rejection notification", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let fixture;
  try {
    fixture = await createFixture(prisma, "handler_cancelled");
    const service = createPaymentCallbackService({ prismaClient: prisma });
    const invoke = () => service.handleZarinpalCallback({
      authority: fixture.authority,
      callbackStatus: "NOK",
    });

    await assert.rejects(invoke, (error) => error.status === 409);
    await assert.rejects(invoke, (error) => error.status === 409);

    const [payment, order, notifications] = await Promise.all([
      prisma.payment.findUnique({ where: { id: fixture.paymentId } }),
      prisma.order.findUnique({ where: { id: fixture.orderId } }),
      prisma.adminNotification.count({
        where: { eventKey: `payment:${fixture.paymentId}:callback-rejected:NOK` },
      }),
    ]);
    assert.equal(payment.status, "REQUESTED");
    assert.equal(order.status, "PENDING");
    assert.equal(notifications, 1);
  } finally {
    await cleanup(prisma, fixture);
    await prisma.$disconnect();
  }
});
