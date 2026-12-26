import assert from "node:assert/strict";
import test from "node:test";
import { createPaymentCallbackService } from "../src/services/paymentCallback.service.js";

const payment = {
  id: 41,
  orderId: 73,
  status: "REQUESTED",
  amountRial: 1250000,
  authority: "A000000000000000000000000000000041",
  refId: null,
  merchantIdSnapshot: "integration-merchant",
  order: { status: "PENDING" },
};

const createTransaction = () => ({
  payment: {
    async findUnique() {
      return { ...payment, order: { status: "PENDING" } };
    },
  },
});

test("retries PostgreSQL serialization conflicts wrapped by the Prisma driver adapter", async () => {
  let transactionCalls = 0;
  let verifyCalls = 0;
  const delays = [];
  const prismaClient = {
    payment: {
      async findUnique() {
        return payment;
      },
    },
    async $transaction(callback) {
      transactionCalls += 1;
      if (transactionCalls <= 2) {
        const error = new Error("TransactionWriteConflict");
        error.name = "DriverAdapterError";
        error.cause = { code: "40001", message: "could not serialize access" };
        throw error;
      }
      return callback(createTransaction());
    },
  };

  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => {
      verifyCalls += 1;
      return { code: 100, refId: "retry-reference-41" };
    },
    persistVerifiedPayment: async (_tx, context) => ({
      status: "success",
      orderId: context.currentPayment.orderId,
      referenceId: context.referenceId,
    }),
    sleep: async (ms) => { delays.push(ms); },
  });

  const result = await service.handleZarinpalCallback({
    authority: payment.authority,
    callbackStatus: "OK",
  });

  assert.deepEqual(result, {
    status: "success",
    orderId: payment.orderId,
    referenceId: "retry-reference-41",
  });
  assert.equal(transactionCalls, 3);
  assert.equal(verifyCalls, 1, "gateway Verify must not be repeated for DB-only retries");
  assert.deepEqual(delays, [50, 100]);
});


test("audits admin reconciliation when payment was already paid before Verify starts", async () => {
  let paymentReads = 0;
  let auditCreates = 0;
  let verifyCalls = 0;
  const prismaClient = {
    payment: {
      async findUnique() {
        paymentReads += 1;
        if (paymentReads === 1) {
          return { id: 41, authority: payment.authority, status: "REQUESTED" };
        }
        return {
          ...payment,
          status: "PAID",
          refId: "already-paid-reference",
          order: { status: "PAID" },
        };
      },
    },
    async $transaction(callback) {
      return callback({
        adminAuditLog: {
          async create({ data }) {
            auditCreates += 1;
            assert.equal(data.adminId, 9001);
            assert.equal(data.action, "PAYMENT_RECONCILIATION");
            assert.equal(data.details.result, "already_paid_before_verification");
          },
        },
      });
    },
  };

  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => {
      verifyCalls += 1;
      return { code: 100, refId: "unexpected" };
    },
  });

  const result = await service.reconcileRequestedPaymentById(41, 9001);

  assert.deepEqual(result, {
    status: "success",
    orderId: payment.orderId,
    referenceId: "already-paid-reference",
  });
  assert.equal(paymentReads, 2);
  assert.equal(auditCreates, 1);
  assert.equal(verifyCalls, 0, "an already-paid payment must not be sent to gateway Verify again");
});

test("does not retry non-serialization transaction errors", async () => {
  let transactionCalls = 0;
  const expectedError = new Error("database unavailable");
  const prismaClient = {
    payment: {
      async findUnique() {
        return payment;
      },
    },
    async $transaction(callback) {
      transactionCalls += 1;
      if (transactionCalls === 1) throw expectedError;
      return callback({});
    },
  };

  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => ({ code: 100, refId: "retry-reference-42" }),
    notificationCreator: async () => {},
    sleep: async () => {},
  });

  await assert.rejects(
    service.handleZarinpalCallback({
      authority: payment.authority,
      callbackStatus: "OK",
    }),
    (error) => error === expectedError,
  );
  assert.equal(transactionCalls, 2, "one failed persistence transaction and one best-effort alert transaction");
});


test("alerts admins with an idempotent event when gateway Verify is unavailable", async () => {
  const notifications = [];
  const prismaClient = {
    payment: { async findUnique() { return payment; } },
    async $transaction(callback) {
      return callback({ adminNotification: {} });
    },
  };
  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => { throw new Error("gateway timeout"); },
    notificationCreator: async (_tx, notification) => { notifications.push(notification); },
  });

  await assert.rejects(
    service.handleZarinpalCallback({ authority: payment.authority, callbackStatus: "OK" }),
    (error) => error.status === 503,
  );
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].type, "PAYMENT_RECONCILIATION_REQUIRED");
  assert.equal(notifications[0].eventKey, "payment:41:reconciliation-required:GATEWAY_VERIFY_UNAVAILABLE");
  assert.equal(notifications[0].paymentId, payment.id);
});

test("alerts admins when gateway Verify does not confirm the payment", async () => {
  const notifications = [];
  const prismaClient = {
    payment: { async findUnique() { return payment; } },
    async $transaction(callback) {
      return callback({});
    },
  };
  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => ({ code: 0, refId: null }),
    notificationCreator: async (_tx, notification) => { notifications.push(notification); },
  });

  await assert.rejects(
    service.handleZarinpalCallback({ authority: payment.authority, callbackStatus: "OK" }),
    (error) => error.status === 409,
  );
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].eventKey, "payment:41:reconciliation-required:GATEWAY_VERIFY_NOT_CONFIRMED");
});

test("alerts admins when a gateway-verified payment cannot be persisted", async () => {
  const notifications = [];
  let transactionCalls = 0;
  const prismaClient = {
    payment: { async findUnique() { return payment; } },
    async $transaction(callback) {
      transactionCalls += 1;
      if (transactionCalls === 1) {
        return callback({
          payment: {
            async findUnique() { return { ...payment, order: { status: "PENDING" } }; },
          },
        });
      }
      return callback({});
    },
  };
  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => ({ code: 100, refId: "gateway-reference-41" }),
    persistVerifiedPayment: async () => { throw new Error("database write failed"); },
    notificationCreator: async (_tx, notification) => { notifications.push(notification); },
    sleep: async () => {},
  });

  await assert.rejects(
    service.handleZarinpalCallback({ authority: payment.authority, callbackStatus: "OK" }),
    /database write failed/,
  );
  assert.equal(transactionCalls, 2);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].eventKey, "payment:41:reconciliation-required:VERIFIED_PAYMENT_PERSISTENCE_FAILED");
});


test("preserves rejected callback response when the best-effort alert fails", async () => {
  let transactionCalls = 0;
  const prismaClient = {
    payment: { async findUnique() { return payment; } },
    async $transaction(callback) {
      transactionCalls += 1;
      return callback({});
    },
  };
  const service = createPaymentCallbackService({
    prismaClient,
    notificationCreator: async () => { throw new Error("notification storage unavailable"); },
  });

  await assert.rejects(
    service.handleZarinpalCallback({
      authority: payment.authority,
      callbackStatus: "DECLINED",
    }),
    (error) => error.status === 409 &&
      error.message.includes("درگاه پرداخت را موفق اعلام نکرده"),
  );
  assert.equal(transactionCalls, 1, "only the isolated alert transaction should be attempted");
});
