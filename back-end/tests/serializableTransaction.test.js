import test from "node:test";
import assert from "node:assert/strict";
import {
  isRetryableTransactionConflict,
  runSerializableTransaction,
} from "../src/utils/serializableTransaction.js";

test("recognizes Prisma serialization conflicts", () => {
  assert.equal(isRetryableTransactionConflict({ code: "P2034" }), true);
  assert.equal(isRetryableTransactionConflict({ code: "40001" }), true);
  assert.equal(isRetryableTransactionConflict({ code: "40P01" }), true);
});

test("recognizes PostgreSQL adapter write conflicts and nested causes", () => {
  assert.equal(isRetryableTransactionConflict({
    name: "DriverAdapterError",
    message: "TransactionWriteConflict",
  }), true);
  assert.equal(isRetryableTransactionConflict({
    name: "DriverAdapterError",
    cause: { code: "40001", message: "could not serialize access due to concurrent update" },
  }), true);
  assert.equal(isRetryableTransactionConflict({
    name: "DriverAdapterError",
    cause: { message: "deadlock detected" },
  }), true);
});

test("does not retry business, validation, or unique-constraint errors", () => {
  assert.equal(isRetryableTransactionConflict({ code: "P2002", message: "Unique constraint failed" }), false);
  assert.equal(isRetryableTransactionConflict({ status: 409, message: "Order already archived" }), false);
  assert.equal(isRetryableTransactionConflict(new Error("Invalid payment state")), false);
});

test("retries a transient adapter conflict and commits on the next attempt", async () => {
  let calls = 0;
  const fakePrisma = {
    async $transaction(callback, options) {
      assert.equal(options.isolationLevel, "Serializable");
      calls += 1;
      if (calls === 1) {
        throw Object.assign(new Error("TransactionWriteConflict"), { name: "DriverAdapterError" });
      }
      return callback({ attempt: calls });
    },
  };

  const result = await runSerializableTransaction(
    fakePrisma,
    async (tx) => tx.attempt,
    { maxAttempts: 3, baseDelayMs: 0 },
  );

  assert.equal(result, 2);
  assert.equal(calls, 2);
});

test("retries nested PostgreSQL serialization failures up to the configured limit", async () => {
  let calls = 0;
  const conflict = Object.assign(new Error("adapter error"), {
    cause: { code: "40001", message: "could not serialize access" },
  });
  const fakePrisma = {
    async $transaction() {
      calls += 1;
      throw conflict;
    },
  };

  await assert.rejects(
    runSerializableTransaction(fakePrisma, async () => null, { maxAttempts: 4, baseDelayMs: 0 }),
    (error) => error === conflict,
  );
  assert.equal(calls, 4);
});

test("does not retry a non-serialization failure", async () => {
  let calls = 0;
  const failure = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
  const fakePrisma = {
    async $transaction() {
      calls += 1;
      throw failure;
    },
  };

  await assert.rejects(
    runSerializableTransaction(fakePrisma, async () => null, { maxAttempts: 5, baseDelayMs: 0 }),
    (error) => error === failure,
  );
  assert.equal(calls, 1);
});
