import test from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/prisma.js";
import { createAdminNotification, enqueueAdminNotification } from "../src/services/adminNotification.service.js";
import { dispatchAdminNotificationOutboxBatch } from "../src/services/adminNotificationOutbox.service.js";

const databaseUrl = new URL(process.env.DATABASE_URL || "postgresql://localhost/persoona_test");
const safeDatabase = process.env.NODE_ENV === "test" &&
  process.env.RUN_DB_INTEGRATION_TESTS === "1" &&
  ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname) &&
  databaseUrl.pathname === "/persoona_test";

test("outbox fan-out remains retryable when no active admin recipients exist", async () => {
  const db = {
    $transaction: async (callback) => callback({
      $queryRaw: async () => [],
    }),
  };
  await assert.rejects(
    () => createAdminNotification(db, {
      eventKey: "OUTBOX_NO_RECIPIENTS_TEST",
      type: "ORDER",
      title: "No active recipients",
      message: "The event must remain retryable until an admin can receive it.",
      href: "/admin/orders",
    }),
    /No active admin notification recipients/,
  );
});

test("admin notification fan-out excludes inactive and soft-deleted administrators", { skip: !safeDatabase, timeout: 30000 }, async () => {
  const suffix = (await import("node:crypto")).randomUUID();
  const eventKey = "OUTBOX_RECIPIENT_FILTER:" + suffix;
  const inactiveUsername = "outbox-inactive-" + suffix;
  const deletedUsername = "outbox-deleted-" + suffix;
  const activeUsername = "outbox-active-" + suffix;
  const createdUsers = [];
  const payload = {
    eventKey,
    type: "ORDER",
    title: "Recipient filter integration test",
    message: "Only active, non-deleted administrators should receive this event.",
    href: "/admin/orders",
  };

  try {
    const inactiveAdmin = await prisma.user.create({
      data: { username: inactiveUsername, passwordHash: "integration-test-only", role: "ADMIN", isActive: false },
      select: { id: true },
    });
    createdUsers.push(inactiveAdmin.id);

    const deletedAdmin = await prisma.user.create({
      data: { username: deletedUsername, passwordHash: "integration-test-only", role: "ADMIN", isActive: true, deletedAt: new Date() },
      select: { id: true },
    });
    createdUsers.push(deletedAdmin.id);

    const activeAdmin = await prisma.user.create({
      data: { username: activeUsername, passwordHash: "integration-test-only", role: "ADMIN", isActive: true, deletedAt: null },
      select: { id: true },
    });
    createdUsers.push(activeAdmin.id);

    await createAdminNotification(prisma, payload);
    const recipients = await prisma.adminNotification.findMany({
      where: { eventKey },
      select: { recipientAdminId: true },
    });
    const recipientIds = new Set(recipients.map(({ recipientAdminId }) => recipientAdminId));

    assert.ok(recipientIds.has(activeAdmin.id), "An active, non-deleted administrator must receive the event.");
    assert.equal(recipientIds.has(inactiveAdmin.id), false, "An inactive administrator must not receive the event.");
    assert.equal(recipientIds.has(deletedAdmin.id), false, "A soft-deleted administrator must not receive the event.");
  } finally {
    await prisma.adminNotification.deleteMany({ where: { eventKey } });
    if (createdUsers.length) await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
  }
});

test("outbox transaction rollback and concurrent dispatch are safe", { skip: !safeDatabase, timeout: 30000 }, async (t) => {
  const eventKey = "OUTBOX_INTEGRATION:" + (await import("node:crypto")).randomUUID();
  const username = "outbox-test-" + (await import("node:crypto")).randomUUID();
  let admin;
  const payload = {
    eventKey, type: "ORDER", title: "Outbox integration test",
    message: "Transactional event delivery test", href: "/admin/orders",
  };

  try {
    admin = await prisma.user.create({
      data: { username, passwordHash: "integration-test-only", role: "ADMIN" },
      select: { id: true },
    });
    await assert.rejects(() => prisma.$transaction(async (tx) => {
      await enqueueAdminNotification(tx, payload);
      throw new Error("force transaction rollback");
    }), /force transaction rollback/);
    assert.equal(await prisma.adminNotificationOutbox.findUnique({ where: { eventKey } }), null);

    await prisma.$transaction((tx) => enqueueAdminNotification(tx, payload));
    const [first, second] = await Promise.all([
      dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "outbox-worker-a", eventKey }),
      dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "outbox-worker-b", eventKey }),
    ]);
    assert.equal(first.claimed + second.claimed, 1);
    assert.equal(first.delivered + second.delivered, 1);

    const stored = await prisma.adminNotificationOutbox.findUnique({ where: { eventKey } });
    assert.ok(stored?.deliveredAt);
    assert.equal(stored.lockedAt, null);
    assert.equal(stored.lockedBy, null);

    // Simulate a crash after fan-out but before the outbox delivered marker:
    // replaying the same event must not create duplicate recipient rows.
    const notificationCountBefore = await prisma.adminNotification.count({ where: { eventKey, recipientAdminId: admin.id } });
    assert.equal(notificationCountBefore, 1);
    await prisma.adminNotificationOutbox.update({
      where: { eventKey },
      data: { deliveredAt: null, lockedAt: new Date(Date.now() - 6 * 60 * 1000), lockedBy: "crashed-worker" },
    });
    const replay = await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "outbox-recovery-worker", eventKey });
    assert.equal(replay.claimed, 1);
    assert.equal(replay.delivered, 1);
    const notificationCountAfter = await prisma.adminNotification.count({ where: { eventKey, recipientAdminId: admin.id } });
    assert.equal(notificationCountAfter, notificationCountBefore);
  } finally {
    await prisma.adminNotification.deleteMany({ where: { eventKey } });
    await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey } });
    if (admin?.id) await prisma.user.deleteMany({ where: { id: admin.id } });
    await prisma.$disconnect();
  }
});
