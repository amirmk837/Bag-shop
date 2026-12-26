import { randomUUID } from 'node:crypto';
import prisma from '../config/prisma.js';
import { createAdminNotification } from './adminNotification.service.js';

const DEFAULT_BATCH_SIZE = 25;
const MAX_BACKOFF_MS = 60 * 60 * 1000;
const boundedBatchSize = (value) => { const size = Number(value); return Number.isInteger(size) ? Math.min(Math.max(size, 1), 100) : DEFAULT_BATCH_SIZE; };
const retryDelayMs = (attempts) => Math.min(1000 * (2 ** Math.max(0, Math.min(attempts - 1, 12))), MAX_BACKOFF_MS);
const safeErrorText = (error) => {
  const name = String(error?.name || 'Error').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80) || 'Error';
  const code = String(error?.code || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80);
  return code ? name + ':' + code : name;
};

const claimBatch = async (db, workerId, batchSize, eventKey = null) => db.$transaction(async (tx) => {
  const now = new Date();
  const leaseExpiredBefore = new Date(now.getTime() - 5 * 60 * 1000);
  const candidates = await tx.$queryRaw`
    SELECT "id"
    FROM "AdminNotificationOutbox"
    WHERE "deliveredAt" IS NULL
      AND "availableAt" <= ${now}
      AND ("lockedAt" IS NULL OR "lockedAt" < ${leaseExpiredBefore})
      AND (${eventKey}::text IS NULL OR "eventKey" = ${eventKey})
    ORDER BY "createdAt" ASC, "id" ASC
    LIMIT ${batchSize}
    FOR UPDATE SKIP LOCKED
  `;
  if (!candidates.length) return [];

  const ids = candidates.map((row) => row.id);
  await tx.adminNotificationOutbox.updateMany({
    where: { id: { in: ids } },
    data: { lockedAt: now, lockedBy: workerId, attempts: { increment: 1 } },
  });
  return tx.adminNotificationOutbox.findMany({
    where: { id: { in: ids }, lockedBy: workerId, deliveredAt: null },
    select: { id: true, eventKey: true, eventType: true, payload: true, attempts: true },
  });
});

export const dispatchAdminNotificationOutboxBatch = async ({ db = prisma, batchSize = DEFAULT_BATCH_SIZE, workerId = randomUUID(), eventKey = null } = {}) => {
  if (eventKey !== null && (typeof eventKey !== 'string' || !eventKey.trim() || eventKey.length > 180)) {
    throw new TypeError('eventKey must be a non-empty string of at most 180 characters.');
  }
  const claimed = await claimBatch(db, workerId, boundedBatchSize(batchSize), eventKey);
  const result = { claimed: claimed.length, delivered: 0, retried: 0, failed: 0 };
  for (const event of claimed) {
    try {
      if (!event.payload || typeof event.payload !== 'object' || event.payload.eventKey !== event.eventKey) throw new TypeError('Outbox payload/event key mismatch');
      await createAdminNotification(db, event.payload);
      const marked = await db.adminNotificationOutbox.updateMany({ where: { id: event.id, lockedBy: workerId, deliveredAt: null }, data: { deliveredAt: new Date(), lockedAt: null, lockedBy: null, lastError: null } });
      if (marked.count === 1) result.delivered += 1;
    } catch (error) {
      const delay = retryDelayMs(event.attempts);
      const updated = await db.adminNotificationOutbox.updateMany({ where: { id: event.id, lockedBy: workerId, deliveredAt: null }, data: { availableAt: new Date(Date.now() + delay), lockedAt: null, lockedBy: null, lastError: safeErrorText(error) } });
      if (updated.count === 1) result.retried += 1;
      result.failed += 1;
      console.error('ADMIN_NOTIFICATION_OUTBOX_DISPATCH_FAILED', { eventId: String(event.id), eventType: event.eventType, attempt: event.attempts, errorType: error?.name || 'Error' });
    }
  }
  return result;
};

export const startAdminNotificationOutboxWorker = ({ intervalMs = 2000, batchSize = DEFAULT_BATCH_SIZE, workerId = randomUUID(), db = prisma } = {}) => {
  const safeInterval = Number.isInteger(intervalMs) ? Math.min(Math.max(intervalMs, 500), 30000) : 2000;
  let running = false;
  let stopped = false;
  let inFlight = Promise.resolve();
  const tick = () => {
    if (running || stopped) return inFlight;
    running = true;
    inFlight = (async () => {
      try {
        const result = await dispatchAdminNotificationOutboxBatch({ db, batchSize, workerId });
        if (result.claimed > 0) console.info('ADMIN_NOTIFICATION_OUTBOX_BATCH', { workerId, ...result });
      } catch (error) {
        console.error('ADMIN_NOTIFICATION_OUTBOX_WORKER_ERROR', { workerId, errorType: error?.name || 'Error' });
      } finally {
        running = false;
      }
    })();
    return inFlight;
  };
  void tick();
  const timer = setInterval(tick, safeInterval);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
};