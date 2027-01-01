import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL payment lifecycle verifies Zarinpal callbacks idempotently and commits bank-transfer review atomically", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString("base64");
  const [{ default: prisma }, { handleZarinpalCallback, reconcileRequestedPaymentById }, { reviewBankTransfer }, { updateAdminOrderStatus }, { encryptPaymentSecret }, { dispatchAdminNotificationOutboxBatch }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/paymentCallback.service.js"),
    import("../src/services/bankTransfer.service.js"),
    import("../src/services/adminOrder.service.js"),
    import("../src/utils/paymentSettings.crypto.js"),
    import("../src/services/adminNotificationOutbox.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  let adminId;
  const orderIds = [];
  const paymentIds = [];
  const submissionIds = [];
  const outboxEventKeys = [];

  const createOrderAndPayment = async ({
    label,
    provider,
    paymentStatus,
    amount = 125000,
    legacySnapshot = false,
    providerEnvironment = provider === "ZARINPAL" ? "SANDBOX" : undefined,
    updatedAt,
  }) => {
    const order = await prisma.order.create({
      data: { status: "PENDING", totalAmount: BigInt(amount), shippingCost: 0n },
      select: { id: true },
    });
    orderIds.push(order.id);
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        provider,
        status: paymentStatus,
        amountRial: amount * 10,
        ...(provider === "ZARINPAL" ? {
          authority: `CI-${label}-${suffix}`,
          providerEnvironment,
          ...(updatedAt ? { updatedAt } : {}),
          ...(legacySnapshot
            ? { merchantIdSnapshot: "ci-only-merchant-snapshot" }
            : { merchantIdSnapshotEncrypted: encryptPaymentSecret("ci-only-merchant-snapshot") }),
        } : {
          bankTransferBankNameSnapshot: "CI Bank",
          bankTransferAccountHolderSnapshot: "Persoona CI",
          bankTransferCardNumberSnapshot: "6037990000000000",
        }),
      },
      select: { id: true, authority: true },
    });
    paymentIds.push(payment.id);
    return { orderId: order.id, paymentId: payment.id, authority: payment.authority };
  };

  const createSubmission = async (paymentId, label) => {
    const submission = await prisma.bankTransferSubmission.create({
      data: {
        paymentId,
        bankNameSnapshot: "CI Bank",
        accountHolderSnapshot: "Persoona CI",
        cardNumberSnapshot: "6037990000000000",
        receiptStorageKey: `00000000-0000-4000-8000-${String(submissionIds.length + 1).padStart(12, "0")}.jpg`,
        receiptMimeType: "image/jpeg",
        receiptSize: 128,
        receiptSha256: "a".repeat(64),
        customerNote: label,
        status: "PENDING",
      },
      select: { id: true },
    });
    submissionIds.push(submission.id);
    return submission.id;
  };

  try {
    const admin = await prisma.user.create({
      data: { username: `ci-payment-admin-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN" },
      select: { id: true },
    });
    adminId = admin.id;

    // A verified callback must atomically pay both records. A duplicate callback
    // returns the stored reference without calling the gateway a second time.
    const online = await createOrderAndPayment({
      label: "ONLINE",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
    });
    let verificationCalls = 0;
    const verifyPayment = async ({ merchantId, amountRial, authority }) => {
      verificationCalls += 1;
      assert.equal(merchantId, "ci-only-merchant-snapshot");
      assert.equal(amountRial, 1250000);
      assert.equal(authority, online.authority);
      return { code: 100, refId: "CI-ZARINPAL-REFERENCE-001" };
    };

    const firstCallback = await handleZarinpalCallback({
      authority: online.authority,
      callbackStatus: "OK",
      verifyPayment,
    });
    const duplicateCallback = await handleZarinpalCallback({
      authority: online.authority,
      callbackStatus: "OK",
      verifyPayment,
    });
    assert.equal(firstCallback.status, "success");
    assert.equal(duplicateCallback.status, "success");
    assert.equal(duplicateCallback.referenceId, "CI-ZARINPAL-REFERENCE-001");
    assert.equal(verificationCalls, 1, "A duplicate callback must not re-verify an already paid transaction.");
    assert.equal(await prisma.adminNotificationOutbox.count({ where: { eventKey: `PAYMENT_PAID:${online.paymentId}` } }), 1, "Duplicate callbacks must retain one durable payment-success event.");
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "PAYMENT_PAID:" + online.paymentId });
    const paidNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: `PAYMENT_PAID:${online.paymentId}` },
      select: { id: true },
    });
    assert.equal(paidNotifications.length, 1, "A successful payment must create one notification per admin, including after duplicate callbacks.");

    const [paidOnlinePayment, paidOnlineOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: online.paymentId }, select: { status: true, refId: true, verifiedAt: true } }),
      prisma.order.findUnique({ where: { id: online.orderId }, select: { status: true } }),
    ]);
    assert.equal(paidOnlinePayment.status, "PAID");
    assert.equal(paidOnlinePayment.refId, "CI-ZARINPAL-REFERENCE-001");
    assert.ok(paidOnlinePayment.verifiedAt);
    assert.equal(paidOnlineOrder.status, "PAID");

    // Two callbacks arriving together may both reach Verify, but must converge
    // on one paid payment/order state and the same persisted reference.
    const concurrent = await createOrderAndPayment({
      label: "CONCURRENT",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
    });
    let concurrentVerifyCalls = 0;
    let releaseConcurrentVerification;
    const concurrentVerificationBarrier = new Promise((resolve) => {
      releaseConcurrentVerification = resolve;
    });
    const concurrentVerifyPayment = async () => {
      concurrentVerifyCalls += 1;
      if (concurrentVerifyCalls === 2) releaseConcurrentVerification();
      await concurrentVerificationBarrier;
      return { code: 100, refId: "CI-ZARINPAL-REFERENCE-CONCURRENT" };
    };
    const concurrentResults = await Promise.all([
      handleZarinpalCallback({
        authority: concurrent.authority,
        verifyPayment: concurrentVerifyPayment,
      }),
      handleZarinpalCallback({
        authority: concurrent.authority,
        verifyPayment: concurrentVerifyPayment,
      }),
    ]);
    assert.deepEqual(concurrentResults.map((result) => result.status), ["success", "success"]);
    assert.equal(concurrentVerifyCalls, 2);
    assert.equal(await prisma.adminNotificationOutbox.count({ where: { eventKey: `PAYMENT_PAID:${concurrent.paymentId}` } }), 1, "Concurrent callbacks must commit one durable payment-success event.");
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "PAYMENT_PAID:" + concurrent.paymentId });
    const [concurrentPayment, concurrentOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: concurrent.paymentId }, select: { status: true, refId: true } }),
      prisma.order.findUnique({ where: { id: concurrent.orderId }, select: { status: true } }),
    ]);
    assert.equal(concurrentPayment.status, "PAID");
    assert.equal(concurrentPayment.refId, "CI-ZARINPAL-REFERENCE-CONCURRENT");
    assert.equal(concurrentOrder.status, "PAID");
    const concurrentNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: `PAYMENT_PAID:${concurrent.paymentId}` },
      select: { id: true },
    });
    assert.equal(concurrentNotifications.length, 1, "Concurrent successful callbacks must not duplicate admin notifications.");

    // A gateway reference already owned by another payment must never pay a
    // second order, even when Verify itself reports success.
    const collision = await createOrderAndPayment({
      label: "REFERENCE-COLLISION",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
    });
    await assert.rejects(
      handleZarinpalCallback({
        authority: collision.authority,
        verifyPayment: async () => ({
          code: 100,
          refId: "CI-ZARINPAL-REFERENCE-001",
        }),
      }),
      (error) => error?.status === 409,
      "A reference ID cannot be claimed by two different payments.",
    );
    const [collisionPayment, collisionOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: collision.paymentId }, select: { status: true, refId: true } }),
      prisma.order.findUnique({ where: { id: collision.orderId }, select: { status: true } }),
    ]);
    assert.equal(collisionPayment.status, "REQUESTED");
    assert.equal(collisionPayment.refId, null);
    assert.equal(collisionOrder.status, "PENDING");

    // The browser's Status query is not authoritative. Even when it says
    // NOK, the server must call Zarinpal Verify and follow the provider result.
    const callbackNotOk = await createOrderAndPayment({
      label: "CALLBACK-NOK-PROVIDER-OK",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
    });
    let verificationDespiteNokCalls = 0;
    const nokCallbackResult = await handleZarinpalCallback({
      authority: callbackNotOk.authority,
      callbackStatus: "NOK",
      verifyPayment: async ({ authority, amountRial }) => {
        verificationDespiteNokCalls += 1;
        assert.equal(authority, callbackNotOk.authority);
        assert.equal(amountRial, 1250000);
        return { code: 100, refId: "CI-CALLBACK-STATUS-IGNORED" };
      },
    });
    assert.equal(nokCallbackResult.status, "success");
    assert.equal(nokCallbackResult.referenceId, "CI-CALLBACK-STATUS-IGNORED");
    assert.equal(verificationDespiteNokCalls, 1, "A browser-supplied NOK status must not skip server-side Verify.");
    const [verifiedDespiteNokPayment, verifiedDespiteNokOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: callbackNotOk.paymentId }, select: { status: true, refId: true, verifiedAt: true } }),
      prisma.order.findUnique({ where: { id: callbackNotOk.orderId }, select: { status: true } }),
    ]);
    assert.equal(verifiedDespiteNokPayment.status, "PAID");
    assert.equal(verifiedDespiteNokPayment.refId, "CI-CALLBACK-STATUS-IGNORED");
    assert.ok(verifiedDespiteNokPayment.verifiedAt);
    assert.equal(verifiedDespiteNokOrder.status, "PAID");
    assert.equal(
      await prisma.adminNotificationOutbox.count({ where: { eventKey: `PAYMENT_PAID:${callbackNotOk.paymentId}` } }),
      1,
      "A provider-confirmed payment must create one durable success event regardless of browser callback Status.",
    );
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "PAYMENT_PAID:" + callbackNotOk.paymentId });

    // A Verify timeout is an unknown result, never a successful payment.
    const verifyUncertain = await createOrderAndPayment({
      label: "VERIFY-UNCERTAIN",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
    });
    await assert.rejects(
      handleZarinpalCallback({
        authority: verifyUncertain.authority,
        verifyPayment: async () => {
          throw new Error("CI simulated gateway timeout");
        },
      }),
      (error) => error?.status === 503,
      "A Verify timeout must remain pending and require reconciliation.",
    );
    const [uncertainPayment, uncertainOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: verifyUncertain.paymentId }, select: { status: true, refId: true, verifiedAt: true } }),
      prisma.order.findUnique({ where: { id: verifyUncertain.orderId }, select: { status: true } }),
    ]);
    assert.equal(uncertainPayment.status, "REQUESTED");
    assert.equal(uncertainPayment.refId, null);
    assert.equal(uncertainPayment.verifiedAt, null);
    assert.equal(uncertainOrder.status, "PENDING");
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "PAYMENT_VERIFY_UNCERTAIN:" + verifyUncertain.paymentId });

    // An unsuccessful gateway verification must leave payment and order untouched.
    const unverified = await createOrderAndPayment({
      label: "UNVERIFIED",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
      legacySnapshot: true,
    });
    await assert.rejects(
      handleZarinpalCallback({
        authority: unverified.authority,
        callbackStatus: "OK",
        verifyPayment: async () => ({ code: -1, ref_id: "" }),
      }),
      (error) => error?.status === 409,
    );
    const [unchangedPayment, unchangedOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: unverified.paymentId }, select: { status: true, refId: true } }),
      prisma.order.findUnique({ where: { id: unverified.orderId }, select: { status: true } }),
    ]);
    assert.equal(unchangedPayment.status, "REQUESTED");
    assert.equal(unchangedPayment.refId, null);
    assert.equal(unchangedOrder.status, "PENDING");
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "PAYMENT_VERIFY_NOT_CONFIRMED:" + unverified.paymentId });

    // Only an admin Verify with an aged Sandbox authority and a provider code
    // explicitly meaning "no financial operation" or "unsuccessful" may close
    // the payment record. The order and stock remain pending until a separate
    // admin cancellation action is performed.
    const providerUnpaid = await createOrderAndPayment({
      label: "SANDBOX-CONFIRMED-UNPAID",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
      providerEnvironment: "SANDBOX",
      updatedAt: new Date(Date.now() - 16 * 60 * 1000),
    });
    const providerUnpaidEventKey = "PAYMENT_PROVIDER_CONFIRMED_UNPAID:" + providerUnpaid.paymentId;
    outboxEventKeys.push(providerUnpaidEventKey);
    const providerUnpaidResult = await reconcileRequestedPaymentById(
      providerUnpaid.paymentId,
      adminId,
      {
        verifyPayment: async ({ merchantId, amountRial, authority, sandbox }) => {
          assert.equal(merchantId, "ci-only-merchant-snapshot");
          assert.equal(amountRial, 1250000);
          assert.equal(authority, providerUnpaid.authority);
          assert.equal(sandbox, true);
          return { code: -21, refId: null };
        },
      },
    );
    assert.equal(providerUnpaidResult.status, "failed");
    assert.equal(providerUnpaidResult.providerCode, -21);
    assert.equal(providerUnpaidResult.paymentStatus, "FAILED");
    assert.equal(providerUnpaidResult.orderStatus, "PENDING");
    assert.equal(providerUnpaidResult.stockReleased, false);
    const [providerUnpaidPayment, providerUnpaidOrder, providerUnpaidAudit, providerUnpaidEvent] = await Promise.all([
      prisma.payment.findUnique({ where: { id: providerUnpaid.paymentId }, select: { status: true, refId: true, providerEnvironment: true } }),
      prisma.order.findUnique({ where: { id: providerUnpaid.orderId }, select: { status: true, stockReleasedAt: true } }),
      prisma.adminAuditLog.findFirst({
        where: { orderId: providerUnpaid.orderId, action: "PAYMENT_PROVIDER_CONFIRMED_UNPAID" },
        select: { details: true, adminId: true },
      }),
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: providerUnpaidEventKey }, select: { eventKey: true, eventType: true, payload: true } }),
    ]);
    assert.equal(providerUnpaidPayment.status, "FAILED");
    assert.equal(providerUnpaidPayment.refId, null);
    assert.equal(providerUnpaidPayment.providerEnvironment, "SANDBOX");
    assert.equal(providerUnpaidOrder.status, "PENDING");
    assert.equal(providerUnpaidOrder.stockReleasedAt, null);
    assert.equal(providerUnpaidAudit.adminId, adminId);
    assert.equal(providerUnpaidAudit.details.verificationCode, -21);
    assert.equal(providerUnpaidAudit.details.stockReleased, false);
    assert.ok(providerUnpaidEvent);
    assert.equal(providerUnpaidEvent.eventType, "PAYMENT_FAILED");
    assert.equal(providerUnpaidEvent.payload.orderId, providerUnpaid.orderId);
    await dispatchAdminNotificationOutboxBatch({
      db: prisma,
      workerId: "payment-lifecycle-test",
      eventKey: providerUnpaidEventKey,
    });
    const failedPaymentNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: providerUnpaidEventKey, type: "PAYMENT_FAILED" },
      select: { id: true },
    });
    assert.equal(failedPaymentNotifications.length, 1);

    // Releasing stock is a separate, explicit order cancellation after review.
    await updateAdminOrderStatus(
      providerUnpaid.orderId,
      "CANCELLED",
      adminId,
      "Provider confirmed Sandbox payment failure; stock release reviewed",
    );
    const providerUnpaidCancelledOrder = await prisma.order.findUnique({
      where: { id: providerUnpaid.orderId },
      select: { status: true, stockReleasedAt: true },
    });
    assert.equal(providerUnpaidCancelledOrder.status, "CANCELLED");
    assert.ok(providerUnpaidCancelledOrder.stockReleasedAt);

    // A definitive provider failure is not enough while the latest request state is too recent.
    const recentProviderFailure = await createOrderAndPayment({
      label: "SANDBOX-FAILURE-TOO-RECENT",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
      providerEnvironment: "SANDBOX",
    });
    const recentFailureEventKey = "PAYMENT_VERIFY_NOT_CONFIRMED:" + recentProviderFailure.paymentId;
    outboxEventKeys.push(recentFailureEventKey);
    await assert.rejects(
      reconcileRequestedPaymentById(recentProviderFailure.paymentId, adminId, {
        verifyPayment: async () => ({ code: -22, refId: null }),
      }),
      (error) => error?.status === 409,
      "A recent request must remain unresolved even when Verify returns an unsuccessful code.",
    );
    const [recentFailurePayment, recentFailureOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: recentProviderFailure.paymentId }, select: { status: true } }),
      prisma.order.findUnique({ where: { id: recentProviderFailure.orderId }, select: { status: true, stockReleasedAt: true } }),
    ]);
    assert.equal(recentFailurePayment.status, "REQUESTED");
    assert.equal(recentFailureOrder.status, "PENDING");
    assert.equal(recentFailureOrder.stockReleasedAt, null);

    // Production failures are never auto-finalized by this Sandbox-only path.
    const productionProviderFailure = await createOrderAndPayment({
      label: "PRODUCTION-FAILURE-REMAINS-REQUESTED",
      provider: "ZARINPAL",
      paymentStatus: "REQUESTED",
      providerEnvironment: "PRODUCTION",
      updatedAt: new Date(Date.now() - 16 * 60 * 1000),
    });
    const productionFailureEventKey = "PAYMENT_VERIFY_NOT_CONFIRMED:" + productionProviderFailure.paymentId;
    outboxEventKeys.push(productionFailureEventKey);
    await assert.rejects(
      reconcileRequestedPaymentById(productionProviderFailure.paymentId, adminId, {
        verifyPayment: async () => ({ code: -21, refId: null }),
      }),
      (error) => error?.status === 409,
      "The Sandbox failure finalizer must never change a Production payment.",
    );
    const [productionFailurePayment, productionFailureOrder] = await Promise.all([
      prisma.payment.findUnique({ where: { id: productionProviderFailure.paymentId }, select: { status: true } }),
      prisma.order.findUnique({ where: { id: productionProviderFailure.orderId }, select: { status: true, stockReleasedAt: true } }),
    ]);
    assert.equal(productionFailurePayment.status, "REQUESTED");
    assert.equal(productionFailureOrder.status, "PENDING");
    assert.equal(productionFailureOrder.stockReleasedAt, null);

    // Approval changes submission, payment and order in one transaction.
    const approval = await createOrderAndPayment({
      label: "BANK-APPROVE",
      provider: "BANK_TRANSFER",
      paymentStatus: "UNDER_REVIEW",
    });
    const approvalSubmissionId = await createSubmission(approval.paymentId, "approval fixture");
    const approved = await reviewBankTransfer(approvalSubmissionId, "APPROVE", "", adminId);
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "BANK_TRANSFER_REVIEWED:" + approvalSubmissionId });
    const approvalNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: "BANK_TRANSFER_REVIEWED:" + approvalSubmissionId, type: "PAYMENT_SUCCESS" },
      select: { id: true },
    });
    assert.equal(approvalNotifications.length, 1, "Approving a bank-transfer receipt must notify admins exactly once.");
    assert.equal(approved.paymentStatus, "PAID");
    const [approvedSubmission, approvedPayment, approvedOrder, approvalAuditCount] = await Promise.all([
      prisma.bankTransferSubmission.findUnique({ where: { id: approvalSubmissionId }, select: { status: true, reviewedById: true, reviewedAt: true } }),
      prisma.payment.findUnique({ where: { id: approval.paymentId }, select: { status: true, verifiedAt: true } }),
      prisma.order.findUnique({ where: { id: approval.orderId }, select: { status: true, confirmedAt: true } }),
      prisma.adminAuditLog.count({ where: { orderId: approval.orderId, action: "BANK_TRANSFER_APPROVED" } }),
    ]);
    assert.equal(approvedSubmission.status, "APPROVED");
    assert.equal(approvedSubmission.reviewedById, adminId);
    assert.ok(approvedSubmission.reviewedAt);
    assert.equal(approvedPayment.status, "PAID");
    assert.ok(approvedPayment.verifiedAt);
    assert.equal(approvedOrder.status, "PAID");
    assert.ok(approvedOrder.confirmedAt);
    assert.equal(approvalAuditCount, 1);
    await assert.rejects(
      reviewBankTransfer(approvalSubmissionId, "APPROVE", "", adminId),
      (error) => error?.status === 409,
      "A second review must not approve an already reviewed receipt.",
    );

    // Rejection preserves the pending order for a corrected receipt submission.
    const rejection = await createOrderAndPayment({
      label: "BANK-REJECT",
      provider: "BANK_TRANSFER",
      paymentStatus: "UNDER_REVIEW",
    });
    const rejectionSubmissionId = await createSubmission(rejection.paymentId, "rejection fixture");
    const rejected = await reviewBankTransfer(rejectionSubmissionId, "REJECT", "رسید ناخوانا است", adminId);
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "payment-lifecycle-test", eventKey: "BANK_TRANSFER_REVIEWED:" + rejectionSubmissionId });
    const rejectionNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: "BANK_TRANSFER_REVIEWED:" + rejectionSubmissionId, type: "PAYMENT_FAILED" },
      select: { id: true },
    });
    assert.equal(rejectionNotifications.length, 1, "Rejecting a bank-transfer receipt must notify admins exactly once.");
    assert.equal(rejected.paymentStatus, "REJECTED");
    const [rejectedSubmission, rejectedPayment, rejectedOrder, rejectionAuditCount] = await Promise.all([
      prisma.bankTransferSubmission.findUnique({ where: { id: rejectionSubmissionId }, select: { status: true, rejectionReason: true, reviewedById: true } }),
      prisma.payment.findUnique({ where: { id: rejection.paymentId }, select: { status: true, verifiedAt: true } }),
      prisma.order.findUnique({ where: { id: rejection.orderId }, select: { status: true } }),
      prisma.adminAuditLog.count({ where: { orderId: rejection.orderId, action: "BANK_TRANSFER_REJECTED" } }),
    ]);
    assert.equal(rejectedSubmission.status, "REJECTED");
    assert.equal(rejectedSubmission.rejectionReason, "رسید ناخوانا است");
    assert.equal(rejectedSubmission.reviewedById, adminId);
    assert.equal(rejectedPayment.status, "REJECTED");
    assert.equal(rejectedPayment.verifiedAt, null);
    assert.equal(rejectedOrder.status, "PENDING");
    assert.equal(rejectionAuditCount, 1);
    await assert.rejects(
      reviewBankTransfer(rejectionSubmissionId, "REJECT", "تکرار بررسی", adminId),
      (error) => error?.status === 409,
      "A second review must not reject an already reviewed receipt.",
    );
  } finally {
    if (outboxEventKeys.length) {
      await prisma.adminNotification.deleteMany({ where: { eventKey: { in: outboxEventKeys } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: outboxEventKeys } } });
    }
    if (submissionIds.length) {
      await prisma.bankTransferSubmission.deleteMany({ where: { id: { in: submissionIds } } });
    }
    if (paymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    if (orderIds.length) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }
});
