import test from "node:test";
import assert from "node:assert/strict";
import { enqueueAdminNotification } from "../src/services/adminNotification.service.js";
import { dispatchAdminNotificationOutboxBatch } from "../src/services/adminNotificationOutbox.service.js";

const event = {
  id: 11n,
  eventKey: "ORDER_CREATED:42",
  eventType: "ORDER",
  attempts: 1,
  payload: {
    eventKey: "ORDER_CREATED:42",
    type: "ORDER",
    title: "سفارش جدید",
    message: "سفارش شماره ۴۲ ثبت شد.",
    href: "/admin/orders",
    orderId: 42,
  },
};

test("enqueue writes a normalized event through the caller transaction", async () => {
  let captured;
  const tx = { adminNotificationOutbox: { create: async (args) => { captured = args; return { id: 1n }; } } };
  await enqueueAdminNotification(tx, event.payload);
  assert.equal(captured.data.eventKey, event.eventKey);
  assert.equal(captured.data.eventType, "ORDER");
  assert.equal(captured.data.payload.orderId, 42);
});

test("enqueue rejects malformed event keys before writing", async () => {
  let writes = 0;
  const tx = { adminNotificationOutbox: { create: async () => { writes += 1; } } };
  await assert.rejects(() => enqueueAdminNotification(tx, { ...event.payload, eventKey: "" }), TypeError);
  assert.equal(writes, 0);
});

test("dispatcher fans out and marks a claimed event delivered", async () => {
  let delivered = false;
  let transactionCount = 0;
  const db = {
    $transaction: async (operation) => {
      transactionCount += 1;
      if (transactionCount === 1) return operation({
        $queryRaw: async () => [{ id: event.id }],
        adminNotificationOutbox: {
          updateMany: async () => ({ count: 1 }),
          findMany: async () => [{ ...event, attempts: event.attempts + 1 }],
        },
      });
      return operation({
        $queryRaw: async () => [{ id: 700 }],
        adminNotification: { createMany: async () => ({ count: 1 }) },
      });
    },
    adminNotificationOutbox: {
      updateMany: async ({ data }) => {
        if (data.deliveredAt) delivered = true;
        return { count: 1 };
      },
    },
  };
  const result = await dispatchAdminNotificationOutboxBatch({ db, workerId: "worker-test" });
  assert.deepEqual(result, { claimed: 1, delivered: 1, retried: 0, failed: 0 });
  assert.equal(delivered, true);
});

test("dispatcher schedules retry and releases lease after fan-out failure", async () => {
  let retryData;
  let transactionCount = 0;
  const db = {
    $transaction: async (operation) => {
      transactionCount += 1;
      if (transactionCount === 1) return operation({
        $queryRaw: async () => [{ id: event.id }],
        adminNotificationOutbox: {
          updateMany: async () => ({ count: 1 }),
          findMany: async () => [{ ...event, attempts: event.attempts + 1 }],
        },
      });
      return operation({
        $queryRaw: async () => [{ id: 700 }],
        adminNotification: {
          createMany: async () => { throw new Error("temporary database outage"); },
        },
      });
    },
    adminNotificationOutbox: {
      updateMany: async ({ data }) => { retryData = data; return { count: 1 }; },
    },
  };
  const result = await dispatchAdminNotificationOutboxBatch({ db, workerId: "worker-test" });
  assert.deepEqual(result, { claimed: 1, delivered: 0, retried: 1, failed: 1 });
  assert.equal(retryData.lockedAt, null);
  assert.equal(retryData.lockedBy, null);
  assert.ok(retryData.availableAt instanceof Date);
  assert.equal(retryData.lastError, "Error");
});

test("dispatcher retains an event when no active admin recipients exist", async () => {
  let retryData;
  let delivered = false;
  let transactionCount = 0;
  const db = {
    $transaction: async (operation) => {
      transactionCount += 1;
      if (transactionCount === 1) return operation({
        $queryRaw: async () => [{ id: event.id }],
        adminNotificationOutbox: {
          updateMany: async () => ({ count: 1 }),
          findMany: async () => [{ ...event, attempts: event.attempts + 1 }],
        },
      });
      return operation({ $queryRaw: async () => [] });
    },
    adminNotificationOutbox: {
      updateMany: async ({ data }) => {
        if (data.deliveredAt) delivered = true;
        else retryData = data;
        return { count: 1 };
      },
    },
  };

  const result = await dispatchAdminNotificationOutboxBatch({ db, workerId: "no-recipient-worker" });
  assert.deepEqual(result, { claimed: 1, delivered: 0, retried: 1, failed: 1 });
  assert.equal(delivered, false);
  assert.equal(retryData.lastError, "Error:NO_ACTIVE_ADMIN_RECIPIENTS");
  assert.equal(retryData.lockedAt, null);
  assert.equal(retryData.lockedBy, null);
  assert.ok(retryData.availableAt instanceof Date);
});
