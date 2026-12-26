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

test("does not retry non-serialization transaction errors", async () => {
  let transactionCalls = 0;
  const expectedError = new Error("database unavailable");
  const prismaClient = {
    payment: {
      async findUnique() {
        return payment;
      },
    },
    async $transaction() {
      transactionCalls += 1;
      throw expectedError;
    },
  };

  const service = createPaymentCallbackService({
    prismaClient,
    verifyPayment: async () => ({ code: 100, refId: "retry-reference-42" }),
    sleep: async () => {},
  });

  await assert.rejects(
    service.handleZarinpalCallback({
      authority: payment.authority,
      callbackStatus: "OK",
    }),
    (error) => error === expectedError,
  );
  assert.equal(transactionCalls, 1);
});
