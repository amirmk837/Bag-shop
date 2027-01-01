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
  const submissionIds = [];
  let adminId = null;

  const createAttempt = async (label, status, provider = "ZARINPAL") => {
    const attempt = await prisma.checkoutPaymentAttempt.create({
      data: {
        provider,
        status,
        amountRial: 1250000,
        idempotencyKey: `ci-manual-refund-${label}-${suffix}`,
        requestFingerprint: "a".repeat(64),
        checkoutSnapshotEncrypted: "ci-only-encrypted-snapshot-placeholder",
        ...(provider === "ZARINPAL"
          ? {
              providerEnvironment: "SANDBOX",
              authority: `CI-MANUAL-REFUND-AUTH-${label}-${suffix}`,
              refId: `CI-MANUAL-REFUND-GATEWAY-REF-${label}-${suffix}`,
              verifiedAt: new Date(),
            }
          : {
              verifiedAt: new Date(),
              bankTransferBankNameSnapshot: "CI Bank",
              bankTransferAccountHolderSnapshot: "CI Account",
              bankTransferCardNumberSnapshot: "6037990000000000",
            }),
      },
      select: { id: true },
    });
    attemptIds.push(attempt.id);
    return attempt.id;
  };

  const createApprovedReceipt = async (checkoutAttemptId, label) => {
    const submission = await prisma.bankTransferCheckoutSubmission.create({
      data: {
        checkoutAttemptId,
        bankNameSnapshot: "CI Bank",
        accountHolderSnapshot: "CI Account",
        cardNumberSnapshot: "6037990000000000",
        receiptStorageKey: `ci-manual-refund-${label}-${suffix}.jpg`,
        receiptMimeType: "image/jpeg",
        receiptSize: 128,
        receiptSha256: "b".repeat(64),
        status: "APPROVED",
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
      select: { id: true },
    });
    submissionIds.push(submission.id);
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

    const attemptId = await createAttempt("ZARINPAL", "NEEDS_REVIEW");
    const bankTransferAttemptId = await createAttempt("BANK", "NEEDS_REVIEW", "BANK_TRANSFER");
    await createApprovedReceipt(bankTransferAttemptId, "BANK");

    const pendingAttemptId = await createAttempt("PENDING", "REQUESTED");
    const unresolvedQueue = await getPaymentReconciliationQueue({ page: 1, pageSize: 100 });
    assert.ok(
      unresolvedQueue.items.some((item) => item.checkoutAttemptId === bankTransferAttemptId),
      "An approved bank-transfer checkout without an order must appear in the refund reconciliation queue.",
    );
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

    const bankResult = await recordManualCheckoutRefund(
      bankTransferAttemptId,
      { ...payload, refundReference: `CARD-REFUND-${suffix}` },
      adminId,
    );
    assert.equal(bankResult.status, "refunded", "An admin-approved card-transfer receipt can be refunded and resolved.");

    const [refundedAttempt, bankRefundedAttempt, auditLogs, remainingQueue] = await Promise.all([
      prisma.checkoutPaymentAttempt.findUnique({
        where: { id: attemptId },
        select: {
          status: true,
          refId: true,
          verifiedAt: true,
          payment: { select: { id: true, orderId: true } },
        },
      }),
      prisma.checkoutPaymentAttempt.findUnique({
        where: { id: bankTransferAttemptId },
        select: { status: true, payment: { select: { id: true, orderId: true } } },
      }),
      prisma.adminAuditLog.findMany({
        where: {
          adminId,
          action: "PAYMENT_RECONCILIATION",
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: { in: [attemptId, bankTransferAttemptId] },
        },
        orderBy: { targetId: "asc" },
        select: { targetId: true, details: true },
      }),
      getPaymentReconciliationQueue({ page: 1, pageSize: 100 }),
    ]);

    assert.equal(refundedAttempt.status, "REFUNDED");
    assert.equal(refundedAttempt.refId, `CI-MANUAL-REFUND-GATEWAY-REF-ZARINPAL-${suffix}`);
    assert.ok(refundedAttempt.verifiedAt);
    assert.equal(refundedAttempt.payment, null, "Recording a refund must not create an order or payment.");
    assert.equal(bankRefundedAttempt.status, "REFUNDED");
    assert.equal(bankRefundedAttempt.payment, null);
    assert.equal(auditLogs.length, 2, "Each refund resolution must create exactly one audit record.");

    const zarinpalAudit = auditLogs.find((entry) => entry.targetId === attemptId);
    assert.deepEqual(zarinpalAudit.details, {
      result: "manual_refund_confirmed_by_admin",
      refundReference: payload.refundReference,
      note: payload.note,
      provider: "ZARINPAL",
      gatewayReferenceId: `CI-MANUAL-REFUND-GATEWAY-REF-ZARINPAL-${suffix}`,
      externalRefundPerformedByApplication: false,
    });

    const bankAudit = auditLogs.find((entry) => entry.targetId === bankTransferAttemptId);
    assert.equal(bankAudit.details.provider, "BANK_TRANSFER");
    assert.equal(bankAudit.details.refundReference, `CARD-REFUND-${suffix}`);
    assert.equal(bankAudit.details.externalRefundPerformedByApplication, false);

    assert.equal(
      remainingQueue.items.some((item) =>
        [attemptId, bankTransferAttemptId].includes(item.checkoutAttemptId)
      ),
      false,
      "Manually resolved refunds must leave the unresolved payment queue.",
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
    }
    if (submissionIds.length) {
      await prisma.bankTransferCheckoutSubmission.deleteMany({
        where: { id: { in: submissionIds } },
      });
    }
    if (attemptIds.length) {
      await prisma.checkoutPaymentAttempt.deleteMany({
        where: { id: { in: attemptIds } },
      });
    }
    if (adminId) {
      await prisma.adminAuditLog.deleteMany({ where: { adminId } });
      await prisma.user.deleteMany({ where: { id: adminId } });
    }
    await prisma.$disconnect();
  }
});
