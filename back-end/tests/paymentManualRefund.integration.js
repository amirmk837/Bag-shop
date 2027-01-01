import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL manual refund recording is restricted, audited and idempotent", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname),
    "Refusing to run integration tests against a remote database.",
  );
  assert.equal(
    databaseUrl.pathname,
    "/persoona_test",
    "Integration tests are restricted to the disposable persoona_test database.",
  );

  const [{ default: prisma }, { recordManualCheckoutRefund, getPaymentReconciliationQueue }] =
    await Promise.all([
      import("../src/config/prisma.js"),
      import("../src/services/adminOrder.service.js"),
    ]);

  const suffix = crypto.randomUUID();
  const attemptIds = [];
  let adminId = null;

  const createAttempt = async (label, status) => {
    const attempt = await prisma.checkoutPaymentAttempt.create({
      data: {
        provider: "ZARINPAL",
        status,
        amountRial: 1250000,
        idempotencyKey: `ci-manual-refund-${label}-${suffix}`,
        requestFingerprint: "a".repeat(64),
        checkoutSnapshotEncrypted: "ci-only-encrypted-snapshot-placeholder",
        providerEnvironment: "SANDBOX",
        authority: `CI-MANUAL-REFUND-AUTH-${label}-${suffix}`,
        ...(status === "NEEDS_REVIEW"
          ? {
              refId: `CI-MANUAL-REFUND-GATEWAY-REF-${suffix}`,
              verifiedAt: new Date(),
            }
          : {}),
      },
      select: { id: true },
    });
    attemptIds.push(attempt.id);
    return attempt.id;
  };

  try {
    const admin = await prisma.user.create({
      data: {
        username: `ci-manual-refund-admin-${suffix}`,
        passwordHash: "ci-only-not-a-real-password",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const attemptId = await createAttempt("REVIEW", "NEEDS_REVIEW");
    const pendingAttemptId = await createAttempt("PENDING", "REQUESTED");
    const payload = {
      refundReference: `BANK-REFUND-${suffix}`,
      note: "Refund confirmed externally and checked with the customer.",
    };

    await assert.rejects(
      recordManualCheckoutRefund(attemptId, { refundReference: "x", note: "short" }, adminId),
      (error) => error?.status === 400,
      "A refund reference and a meaningful resolution note are mandatory.",
    );

    const results = await Promise.all([
      recordManualCheckoutRefund(attemptId, payload, adminId),
      recordManualCheckoutRefund(attemptId, payload, adminId),
    ]);
    assert.deepEqual(
      results.map((result) => result.status).sort(),
      ["already_refunded", "refunded"],
      "Concurrent retries must result in one refund record and one idempotent response.",
    );

    const [refundedAttempt, auditLogs, remainingQueue] = await Promise.all([
      prisma.checkoutPaymentAttempt.findUnique({
        where: { id: attemptId },
        select: {
          status: true,
          refId: true,
          verifiedAt: true,
          payment: { select: { id: true, orderId: true } },
        },
      }),
      prisma.adminAuditLog.findMany({
        where: {
          adminId,
          action: "PAYMENT_RECONCILIATION",
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: attemptId,
        },
        select: { details: true },
      }),
      getPaymentReconciliationQueue({ page: 1, pageSize: 100 }),
    ]);

    assert.equal(refundedAttempt.status, "REFUNDED");
    assert.equal(refundedAttempt.refId, `CI-MANUAL-REFUND-GATEWAY-REF-${suffix}`);
    assert.ok(refundedAttempt.verifiedAt);
    assert.equal(refundedAttempt.payment, null, "Recording a refund must not create an order or payment.");
    assert.equal(auditLogs.length, 1, "A refund resolution must create exactly one audit record.");
    assert.deepEqual(auditLogs[0].details, {
      result: "manual_refund_confirmed_by_admin",
      refundReference: payload.refundReference,
      note: payload.note,
      gatewayReferenceId: `CI-MANUAL-REFUND-GATEWAY-REF-${suffix}`,
      externalRefundPerformedByApplication: false,
    });
    assert.equal(
      remainingQueue.items.some((item) => item.checkoutAttemptId === attemptId),
      false,
      "A manually resolved refund must leave the unresolved payment queue.",
    );

    await assert.rejects(
      recordManualCheckoutRefund(pendingAttemptId, payload, adminId),
      (error) => error?.status === 409,
      "A pending payment must never be marked as refunded.",
    );
    const unchanged = await prisma.checkoutPaymentAttempt.findUnique({
      where: { id: pendingAttemptId },
      select: { status: true },
    });
    assert.equal(unchanged.status, "REQUESTED");
    assert.equal(
      await prisma.adminAuditLog.count({
        where: {
          adminId,
          action: "PAYMENT_RECONCILIATION",
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: pendingAttemptId,
        },
      }),
      0,
    );
  } finally {
    if (attemptIds.length) {
      await prisma.adminAuditLog.deleteMany({
        where: {
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: { in: attemptIds },
        },
      });
      await prisma.checkoutPaymentAttempt.deleteMany({
        where: { id: { in: attemptIds } },
      });
    }
    if (adminId) {
      await prisma.user.deleteMany({ where: { id: adminId } });
    }
    await prisma.$disconnect();
  }
});
