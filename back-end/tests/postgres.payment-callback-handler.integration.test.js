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
      assert.equal(notificationCount, 0);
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
      assert.equal(notificationCount, 0);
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
