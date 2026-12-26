import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/prisma.js";
import { enqueueAdminNotification } from "../src/services/adminNotification.service.js";
import { dispatchAdminNotificationOutboxBatch } from "../src/services/adminNotificationOutbox.service.js";

const databaseUrl = new URL(process.env.DATABASE_URL || "postgresql://localhost/persoona_test");
const safeDatabase = process.env.NODE_ENV === "test" &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1" &&
  ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname) &&
  databaseUrl.pathname === "/persoona_test";

test("outbox load: six concurrent workers deliver 60 events exactly once", {
  skip: !safeDatabase,
  timeout: 60000,
}, async () => {
  const runId = randomUUID();
  const eventKeys = Array.from({ length: 60 }, (_, index) => "OUTBOX_LOAD:" + runId + ":" + index);
  const username = "outbox-load-" + runId;
  let admin;

  try {
    admin = await prisma.user.create({
      data: { username, passwordHash: "integration-test-only", role: "ADMIN" },
      select: { id: true },
    });

    await prisma.$transaction(async (tx) => {
      for (const [index, eventKey] of eventKeys.entries()) {
        await enqueueAdminNotification(tx, {
          eventKey,
          type: "ORDER",
          title: "Outbox load test " + index,
          message: "Concurrent delivery verification " + index,
          href: "/admin/orders",
        });
      }
    });

    const startedAt = Date.now();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        dispatchAdminNotificationOutboxBatch({
          db: prisma,
          workerId: "outbox-load-worker-" + index + "-" + runId,
          batchSize: 10,
        }),
      ),
    );
    const elapsedMs = Date.now() - startedAt;
    const claimed = results.reduce((sum, result) => sum + result.claimed, 0);
    const delivered = results.reduce((sum, result) => sum + result.delivered, 0);
    assert.equal(claimed, 60, "All events must be claimed across concurrent workers.");
    assert.equal(delivered, 60, "Every claimed event must be delivered.");
    assert.equal(results.reduce((sum, result) => sum + result.failed, 0), 0);

    const [outboxRows, notificationCount, duplicateGroups] = await Promise.all([
      prisma.adminNotificationOutbox.findMany({
        where: { eventKey: { in: eventKeys } },
        select: { eventKey: true, deliveredAt: true, lockedAt: true, lockedBy: true },
      }),
      prisma.adminNotification.count({
        where: { eventKey: { in: eventKeys }, recipientAdminId: admin.id },
      }),
      prisma.adminNotification.groupBy({
        by: ["eventKey"],
        where: { eventKey: { in: eventKeys }, recipientAdminId: admin.id },
        _count: { _all: true },
        having: { eventKey: { _count: { gt: 1 } } },
      }),
    ]);

    assert.equal(outboxRows.length, 60);
    assert.ok(outboxRows.every((row) => row.deliveredAt && row.lockedAt === null && row.lockedBy === null));
    assert.equal(notificationCount, 60, "Each event must create exactly one recipient notification.");
    assert.equal(duplicateGroups.length, 0, "Concurrent dispatch must not create duplicate recipient rows.");
    console.info("ADMIN_NOTIFICATION_OUTBOX_LOAD_TEST", {
      events: 60,
      workers: 6,
      elapsedMs,
      eventsPerSecond: Math.round((60 / Math.max(elapsedMs, 1)) * 1000),
    });
  } finally {
    await prisma.adminNotification.deleteMany({ where: { eventKey: { in: eventKeys } } });
    await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: eventKeys } } });
    if (admin?.id) await prisma.user.deleteMany({ where: { id: admin.id } });
    await prisma.$disconnect();
  }
});
