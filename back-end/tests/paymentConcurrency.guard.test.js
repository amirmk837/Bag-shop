import assert from "node:assert/strict";
import test from "node:test";
import { assertNoPendingCustomerPayment } from "../src/services/paymentConcurrency.guard.js";

const makeTransaction = ({ lockedUsers = [{ id: 7 }], pendingPayment = null } = {}) => {
  const calls = [];
  return {
    calls,
    tx: {
      async $queryRaw(strings, ...values) {
        calls.push({ operation: "lock-user", sql: strings.join("?"), values });
        return lockedUsers;
      },
      payment: {
        async findFirst(args) {
          calls.push({ operation: "find-pending-payment", args });
          return pendingPayment;
        },
      },
    },
  };
};

test("locks the customer row before checking unresolved Zarinpal payments", async () => {
  const { tx, calls } = makeTransaction();

  assert.equal(await assertNoPendingCustomerPayment(tx, 7), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].operation, "lock-user");
  assert.match(calls[0].sql, /FOR UPDATE/);
  assert.deepEqual(calls[0].values, [7]);
  assert.equal(calls[1].operation, "find-pending-payment");
  assert.deepEqual(calls[1].args.where, {
    provider: "ZARINPAL",
    status: { in: ["CREATED", "REQUESTING", "REQUESTED"] },
    order: { userId: 7, status: "PENDING" },
  });
  assert.deepEqual(calls[1].args.orderBy, { createdAt: "desc" });
});

test("rejects a second payment while a previous payment remains unresolved", async () => {
  const { tx, calls } = makeTransaction({
    pendingPayment: { id: 19, orderId: 41, status: "REQUESTING" },
  });

  await assert.rejects(
    assertNoPendingCustomerPayment(tx, 7),
    (error) => error.status === 409 && /41/.test(error.message),
  );
  assert.deepEqual(calls.map((call) => call.operation), ["lock-user", "find-pending-payment"]);
});

test("does not query payment state when the customer row cannot be locked", async () => {
  const { tx, calls } = makeTransaction({ lockedUsers: [] });

  await assert.rejects(
    assertNoPendingCustomerPayment(tx, 7),
    (error) => error.status === 404,
  );
  assert.deepEqual(calls.map((call) => call.operation), ["lock-user"]);
});
