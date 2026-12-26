CREATE TABLE "AdminNotification" (
    "id" SERIAL NOT NULL,
    "eventKey" VARCHAR(180) NOT NULL,
    "recipientAdminId" INTEGER NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "href" VARCHAR(500),
    "orderId" INTEGER,
    "paymentId" INTEGER,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminNotification_eventKey_recipientAdminId_key" ON "AdminNotification"("eventKey", "recipientAdminId");
CREATE INDEX "AdminNotification_recipientAdminId_readAt_createdAt_idx" ON "AdminNotification"("recipientAdminId", "readAt", "createdAt");
CREATE INDEX "AdminNotification_createdAt_idx" ON "AdminNotification"("createdAt");

ALTER TABLE "AdminNotification" ADD CONSTRAINT "AdminNotification_recipientAdminId_fkey"
FOREIGN KEY ("recipientAdminId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
