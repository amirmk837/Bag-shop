import assert from "node:assert/strict";
import test from "node:test";
process.env.NODE_ENV ||= "test";
process.env.JWT_SECRET ||= "payment-status-unit-test-secret-at-least-32-chars";
process.env.DATABASE_URL ||= "postgresql://unit_test:unit_test@127.0.0.1:5432/persoona_test";
process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";

const { createCustomerPaymentStatusService } = await import("../src/services/paymentStatus.service.js");

const makeService = (findFirst) => {
  const calls = [];
  const service = createCustomerPaymentStatusService({
    prismaClient: {
      order: {
        async findFirst(args) {
          calls.push(args);
          return findFirst(args);
        },
      },
    },
  });
  return { service, calls };
};

test("customer payment status query is scoped to both order id and authenticated owner", async () => {
  const { service, calls } = makeService(async () => null);

  await assert.rejects(
    service.getCustomerPaymentStatus({ userId: 202, orderId: 501 }),
    (error) => error.status === 404,
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].where, { id: 501, userId: 202 });
});

test("payment status returns only the latest payment snapshot for the owning customer", async () => {
  const latest = {
    id: 501,
    status: "PENDING",
    totalAmount: 1250000n,
    payments: [{
      status: "PAID",
      refId: "gateway-reference",
      verifiedAt: new Date("2026-12-26T12:00:00.000Z"),
      amountRial: 12500000n,
    }],
  };
  const { service, calls } = makeService(async () => latest);

  const result = await service.getCustomerPaymentStatus({ userId: 202, orderId: 501 });

  assert.deepEqual(result, {
    orderId: 501,
    orderStatus: "PENDING",
    totalAmount: 1250000n,
    paymentStatus: "PAID",
    amountRial: 12500000n,
    refId: "gateway-reference",
    verifiedAt: latest.payments[0].verifiedAt,
  });
  assert.deepEqual(calls[0].select.payments, {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: {
      status: true,
      refId: true,
      verifiedAt: true,
      amountRial: true,
    },
  });
});

test("invalid customer or order identifiers are rejected before database access", async (t) => {
  const { service, calls } = makeService(async () => {
    throw new Error("database should not be called");
  });

  for (const input of [
    { userId: 0, orderId: 1, expectedStatus: 401 },
    { userId: 1, orderId: 0, expectedStatus: 400 },
    { userId: Number.MAX_SAFE_INTEGER + 1, orderId: 1, expectedStatus: 401 },
    { userId: 1, orderId: Number.MAX_SAFE_INTEGER + 1, expectedStatus: 400 },
  ]) {
    await t.test(JSON.stringify(input), async () => {
      await assert.rejects(
        service.getCustomerPaymentStatus({ userId: input.userId, orderId: input.orderId }),
        (error) => error.status === input.expectedStatus,
      );
    });
  }

  assert.equal(calls.length, 0);
});
