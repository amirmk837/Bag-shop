import test from "node:test";
import assert from "node:assert/strict";
import { dispatchAdminNotificationOutboxBatch } from "../src/services/adminNotificationOutbox.service.js";

test("outbox dispatch retries failed delivery with bounded metadata and releases its lease", async () => {
  const eventKey = "OUTBOX_RETRY_TEST";
  const now = Date.now();
  const updates = [];
  const event = {
    id: 901n,
    eventKey,
    eventType: "ORDER",
    payload: {
      eventKey,
      type: "ORDER",
      title: "Retry test",
      message: "Verify transient delivery recovery",
      href: "/admin/orders",
    },
    attempts: 1,
  };
  let transactionCount = 0;
  const db = {
    $transaction: async (callback) => {
      transactionCount += 1;
      if (transactionCount === 1) return callback({
        $queryRaw: async () => [{ id: event.id }],
        adminNotificationOutbox: {
          updateMany: async (args) => {
            updates.push(args);
            return { count: 1 };
          },
          findMany: async () => [event],
        },
      });
      return callback({
        $queryRaw: async () => [{ id: 700 }],
        adminNotification: {
          createMany: async () => {
            throw Object.assign(new Error("sensitive database detail must not persist"), { code: "TEST_FAILURE" });
          },
        },
      });
    },
    adminNotificationOutbox: {
      updateMany: async (args) => {
        updates.push(args);
        return { count: 1 };
      },
    },
  };

  const result = await dispatchAdminNotificationOutboxBatch({
    db,
    workerId: "retry-test-worker",
    batchSize: 1,
  });

  assert.deepEqual(result, { claimed: 1, delivered: 0, retried: 1, failed: 1 });
  const retryUpdate = updates.at(-1);
  assert.equal(retryUpdate.where.id, event.id);
  assert.equal(retryUpdate.where.lockedBy, "retry-test-worker");
  assert.equal(retryUpdate.data.lockedAt, null);
  assert.equal(retryUpdate.data.lockedBy, null);
  assert.equal(retryUpdate.data.lastError, "Error:TEST_FAILURE");
  assert.ok(retryUpdate.data.availableAt instanceof Date);
  assert.ok(retryUpdate.data.availableAt.getTime() >= now + 900);
  assert.ok(retryUpdate.data.availableAt.getTime() <= now + 5000);
});
