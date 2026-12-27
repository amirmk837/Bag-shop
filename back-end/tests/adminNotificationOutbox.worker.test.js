import test from "node:test";
import assert from "node:assert/strict";
import { startAdminNotificationOutboxWorker } from "../src/services/adminNotificationOutbox.service.js";

test("outbox worker shutdown waits for its active batch and prevents later polls", async () => {
  let releaseBatch;
  let markEntered;
  let transactionCalls = 0;
  const entered = new Promise((resolve) => { markEntered = resolve; });
  const blocked = new Promise((resolve) => { releaseBatch = resolve; });
  const db = {
    $transaction: async (callback) => {
      transactionCalls += 1;
      markEntered();
      await blocked;
      return callback({
        $queryRaw: async () => [],
        adminNotificationOutbox: {
          updateMany: async () => ({ count: 0 }),
          findMany: async () => [],
        },
      });
    },
  };

  const stop = startAdminNotificationOutboxWorker({
    intervalMs: 500,
    workerId: "shutdown-test-worker",
    db,
  });
  await entered;

  let stopped = false;
  const stopping = stop().then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false, "Stop must wait until the active database batch finishes.");

  releaseBatch();
  await stopping;
  assert.equal(stopped, true);
  assert.equal(transactionCalls, 1);

  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(transactionCalls, 1, "No new polling cycle may start after stop resolves.");
});
