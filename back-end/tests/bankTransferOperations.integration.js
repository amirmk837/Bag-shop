import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL bank-transfer operations serialize competing reviews and safely replace rejected receipts", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, {
    privateReceiptDirectory,
    reviewBankTransfer,
    submitBankTransferReceipt,
    getCustomerPrivateReceiptPath,
    getPrivateReceiptPath,
  }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/bankTransfer.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  const userIds = [];
  const orderIds = [];
  const paymentIds = [];
  const submissionIds = [];
  const receiptPaths = [];
  const receiptKeys = [];

  const createUser = async (label, role = "ADMIN") => {
    const user = await prisma.user.create({
      data: {
        username: `ci-bank-ops-${label}-${suffix}`,
        passwordHash: "ci-only-not-a-real-password",
        role,
      },
      select: { id: true },
    });
    userIds.push(user.id);
    return user.id;
  };

  const createPayment = async ({ userId = null, status }) => {
    const order = await prisma.order.create({
      data: { userId, status: "PENDING", totalAmount: 125000n, shippingCost: 0n },
      select: { id: true },
    });
    orderIds.push(order.id);
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        provider: "BANK_TRANSFER",
        status,
        amountRial: 1250000,
        bankTransferBankNameSnapshot: "CI Bank",
        bankTransferAccountHolderSnapshot: "Persoona CI",
        bankTransferCardNumberSnapshot: "6037990000000000",
      },
      select: { id: true },
    });
    paymentIds.push(payment.id);
    return { orderId: order.id, paymentId: payment.id };
  };

  const createSubmission = async (paymentId, { status = "PENDING", receiptStorageKey, reviewedById = null } = {}) => {
    const submission = await prisma.bankTransferSubmission.create({
      data: {
        paymentId,
        bankNameSnapshot: "CI Bank",
        accountHolderSnapshot: "Persoona CI",
        cardNumberSnapshot: "6037990000000000",
        receiptStorageKey,
        receiptMimeType: "image/jpeg",
        receiptSize: 128,
        receiptSha256: "b".repeat(64),
        status,
        reviewedById,
        reviewedAt: status === "PENDING" ? null : new Date(),
        rejectionReason: status === "REJECTED" ? "رسید قبلی ناخوانا بود" : null,
      },
      select: { id: true },
    });
    submissionIds.push(submission.id);
    receiptKeys.push(receiptStorageKey);
    return submission.id;
  };

  try {
    const adminA = await createUser("admin-a");
    const adminB = await createUser("admin-b");

    // Two administrators make opposing decisions at the same time. Exactly
    // one transition and one audit event may commit.
    const competing = await createPayment({ status: "UNDER_REVIEW" });
    const competingKey = `${crypto.randomUUID()}.jpg`;
    const competingSubmissionId = await createSubmission(competing.paymentId, { receiptStorageKey: competingKey });
    const decisions = await Promise.allSettled([
      reviewBankTransfer(competingSubmissionId, "APPROVE", "", adminA),
      reviewBankTransfer(competingSubmissionId, "REJECT", "رسید نیازمند اصلاح است", adminB),
    ]);
    const fulfilled = decisions.filter((result) => result.status === "fulfilled");
    const rejected = decisions.filter((result) => result.status === "rejected");
    assert.equal(fulfilled.length, 1, "Exactly one administrator must win the concurrent review.");
    assert.equal(rejected.length, 1, "The competing review must be rejected.");
    assert.ok(
      rejected[0].reason?.status === 409 || rejected[0].reason?.code === "P2034",
      `The losing transaction must surface a conflict (received ${rejected[0].reason?.code || rejected[0].reason?.status || rejected[0].reason?.message}).`,
    );

    const [reviewedSubmission, reviewedPayment, reviewedOrder, auditEvents] = await Promise.all([
      prisma.bankTransferSubmission.findUnique({ where: { id: competingSubmissionId }, select: { status: true, reviewedById: true, reviewedAt: true } }),
      prisma.payment.findUnique({ where: { id: competing.paymentId }, select: { status: true } }),
      prisma.order.findUnique({ where: { id: competing.orderId }, select: { status: true } }),
      prisma.adminAuditLog.findMany({ where: { orderId: competing.orderId }, select: { action: true, adminId: true } }),
    ]);
    assert.ok(["APPROVED", "REJECTED"].includes(reviewedSubmission.status));
    assert.ok([adminA, adminB].includes(reviewedSubmission.reviewedById));
    assert.ok(reviewedSubmission.reviewedAt);
    assert.equal(auditEvents.length, 1, "Only the winning review may create an audit event.");
    assert.equal(auditEvents[0].adminId, reviewedSubmission.reviewedById);
    if (reviewedSubmission.status === "APPROVED") {
      assert.equal(reviewedPayment.status, "PAID");
      assert.equal(reviewedOrder.status, "PAID");
      assert.equal(auditEvents[0].action, "BANK_TRANSFER_APPROVED");
    } else {
      assert.equal(reviewedPayment.status, "REJECTED");
      assert.equal(reviewedOrder.status, "PENDING");
      assert.equal(auditEvents[0].action, "BANK_TRANSFER_REJECTED");
    }

    // A rejected receipt may be replaced. The new file is retained, the old
    // private file is removed only after the database transaction commits,
    // and review metadata is reset for the new submission.
    const customer = await createUser("customer", "USER");
    const outsider = await createUser("outsider", "USER");
    const resubmission = await createPayment({ userId: customer, status: "REJECTED" });
    const oldKey = `${crypto.randomUUID()}.jpg`;
    const newKey = `${crypto.randomUUID()}.jpg`;
    const oldPath = path.join(privateReceiptDirectory, oldKey);
    const newPath = path.join(privateReceiptDirectory, newKey);
    receiptPaths.push(oldPath, newPath);
    await fs.mkdir(privateReceiptDirectory, { recursive: true, mode: 0o700 });
    await fs.chmod(privateReceiptDirectory, 0o700);
    await fs.writeFile(oldPath, Buffer.from("old-receipt"), { flag: "wx", mode: 0o600 });
    await fs.writeFile(newPath, Buffer.from("new-receipt"), { flag: "wx", mode: 0o600 });
    const rejectedSubmissionId = await createSubmission(resubmission.paymentId, {
      status: "REJECTED",
      receiptStorageKey: oldKey,
      reviewedById: adminA,
    });

    const submitted = await submitBankTransferReceipt(
      customer,
      resubmission.paymentId,
      { filename: newKey, path: newPath, size: 11, mimetype: "image/jpeg" },
      "رسید اصلاح‌شده",
    );
    assert.equal(submitted.id, rejectedSubmissionId);
    assert.equal(submitted.status, "PENDING");
    assert.equal(submitted.orderId, resubmission.orderId);
    await assert.rejects(fs.access(oldPath), "The replaced receipt must be removed after commit.");
    await fs.access(newPath);

    const [resubmitted, resubmittedPayment, submittedAuditCount] = await Promise.all([
      prisma.bankTransferSubmission.findUnique({
        where: { id: rejectedSubmissionId },
        select: { status: true, receiptStorageKey: true, customerNote: true, rejectionReason: true, reviewedById: true, reviewedAt: true, receiptSha256: true },
      }),
      prisma.payment.findUnique({ where: { id: resubmission.paymentId }, select: { status: true } }),
      prisma.adminAuditLog.count({ where: { orderId: resubmission.orderId, action: "BANK_TRANSFER_SUBMITTED" } }),
    ]);
    assert.equal(resubmitted.status, "PENDING");
    assert.equal(resubmitted.receiptStorageKey, newKey);
    assert.equal(resubmitted.customerNote, "رسید اصلاح‌شده");
    assert.equal(resubmitted.rejectionReason, null);
    assert.equal(resubmitted.reviewedById, null);
    assert.equal(resubmitted.reviewedAt, null);
    assert.equal(resubmitted.receiptSha256, crypto.createHash("sha256").update(Buffer.from("new-receipt")).digest("hex"));
    assert.equal(resubmittedPayment.status, "UNDER_REVIEW");
    assert.equal(submittedAuditCount, 1);

    const customerReceipt = await getCustomerPrivateReceiptPath(customer, resubmission.paymentId);
    assert.equal(customerReceipt.path, newPath);
    assert.equal(customerReceipt.orderId, resubmission.orderId);
    await assert.rejects(
      getCustomerPrivateReceiptPath(outsider, resubmission.paymentId),
      (error) => error?.status === 404,
      "A different customer must not be able to resolve this receipt.",
    );

    // A valid-looking UUID key must still not allow a symlink to escape the
    // private receipt directory.
    const symlinkFixture = await createPayment({ userId: customer, status: "UNDER_REVIEW" });
    const symlinkKey = `${crypto.randomUUID()}.jpg`;
    const symlinkSubmissionId = await createSubmission(symlinkFixture.paymentId, { receiptStorageKey: symlinkKey });
    const outsidePath = path.join(os.tmpdir(), `ci-receipt-outside-${suffix}`);
    const symlinkPath = path.join(privateReceiptDirectory, symlinkKey);
    receiptPaths.push(outsidePath, symlinkPath);
    await fs.writeFile(outsidePath, Buffer.from("outside-private-directory"), { flag: "wx", mode: 0o600 });
    await fs.symlink(outsidePath, symlinkPath);
    await assert.rejects(
      getPrivateReceiptPath(symlinkSubmissionId),
      (error) => error?.status === 404,
      "A symlink stored under the private directory must not be served.",
    );
  } finally {
    await Promise.all(receiptPaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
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
    if (userIds.length) {
      await prisma.adminAuditLog.deleteMany({ where: { adminId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  }
});
