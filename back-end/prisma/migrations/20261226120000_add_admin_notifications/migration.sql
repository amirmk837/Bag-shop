CREATE TABLE "AdminNotification" (
    "id" SERIAL NOT NULL,
    "eventKey" VARCHAR(180) NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "orderId" INTEGER,
    "paymentId" INTEGER,
    "metadata" JSONB,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminNotification_eventKey_key" ON "AdminNotification"("eventKey");
CREATE INDEX "AdminNotification_readAt_createdAt_idx" ON "AdminNotification"("readAt", "createdAt");
CREATE INDEX "AdminNotification_orderId_createdAt_idx" ON "AdminNotification"("orderId", "createdAt");
CREATE INDEX "AdminNotification_paymentId_createdAt_idx" ON "AdminNotification"("paymentId", "createdAt");
