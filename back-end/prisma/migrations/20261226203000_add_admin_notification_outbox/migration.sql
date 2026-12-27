CREATE TABLE "AdminNotificationOutbox" (
    "id" BIGSERIAL NOT NULL,
    "eventKey" VARCHAR(180) NOT NULL,
    "eventType" VARCHAR(80) NOT NULL,
    "payload" JSONB NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" VARCHAR(100),
    "deliveredAt" TIMESTAMP(3),
    "lastError" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdminNotificationOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AdminNotificationOutbox_attempts_check" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "AdminNotificationOutbox_eventKey_key"
ON "AdminNotificationOutbox"("eventKey");

CREATE INDEX "AdminNotificationOutbox_delivery_scan_idx"
ON "AdminNotificationOutbox"("deliveredAt", "availableAt", "lockedAt", "createdAt");
