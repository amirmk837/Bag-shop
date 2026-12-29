import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";
if (enabled) process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 31).toString("base64");

test("PostgreSQL card-transfer checkout creates no order or stock reservation until receipt approval", {
  skip: !enabled,
  timeout: 45000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Restricted to disposable persoona_test.");

  const [
    { default: prisma },
    {
      startBankTransferCheckout,
      submitBankTransferCheckoutReceipt,
      getBankTransferCheckoutStatus,
      reviewBankTransferCheckout,
      checkoutReceiptDirectory,
    },
  ] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/bankTransferCheckout.service.js"),
  ]);

  const suffix = crypto.randomUUID();
  const userIds = [];
  const productIds = [];
  const orderIds = [];
  const attemptIds = [];
  const submissionIds = [];
  const receiptPaths = [];
  const eventKeys = [];
  let accountId = null;
  let shippingMethodId = null;
  let adminId = null;

  const createFixture = async (label, { stock = 5, quantity = 2 } = {}) => {
    const user = await prisma.user.create({
      data: {
        username: "ci-bank-checkout-" + label + "-" + suffix,
        passwordHash: "ci-only-not-a-real-password",
        role: "USER",
      },
      select: { id: true },
    });
    userIds.push(user.id);

    const product = await prisma.product.create({
      data: {
        productCode: "CI-BANK-CHECKOUT-" + label + "-" + suffix,
        title: "Card transfer checkout fixture",
        brand: "CI",
        count: stock,
        price: 100000n,
        images: [],
      },
      select: { id: true },
    });
    productIds.push(product.id);

    await Promise.all([
      prisma.userAddress.create({
        data: {
          userId: user.id,
          recipientName: "CI Customer",
          recipientPhone: "09120000000",
          province: "تهران",
          city: "تهران",
          addressLine: "Disposable bank checkout address",
          postalCode: "1111111111",
        },
      }),
      prisma.productColorStock.create({
        data: { productId: product.id, color: "Black", count: stock },
      }),
    ]);
    const cart = await prisma.cart.create({
      data: {
        userId: user.id,
        items: { create: [{ productId: product.id, quantity, color: "Black" }] },
      },
      select: { id: true },
    });
    return { userId: user.id, productId: product.id, cartId: cart.id, quantity, stock };
  };

  const makeReceipt = async (label) => {
    await fs.mkdir(checkoutReceiptDirectory, { recursive: true, mode: 0o700 });
    await fs.chmod(checkoutReceiptDirectory, 0o700);
    const filename = crypto.randomUUID() + ".jpg";
    const filePath = path.join(checkoutReceiptDirectory, filename);
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from("CI-" + label)]);
    await fs.writeFile(filePath, bytes, { flag: "wx", mode: 0o600 });
    receiptPaths.push(filePath);
    return { filename, path: filePath, size: bytes.length, mimetype: "image/jpeg" };
  };

  const createAttemptAndReceipt = async (fixture, label) => {
    const idempotencyKey = crypto.randomUUID();
    const started = await startBankTransferCheckout(
      fixture.userId,
      shippingMethodId,
      accountId,
      idempotencyKey,
    );
    const replay = await startBankTransferCheckout(
      fixture.userId,
      shippingMethodId,
      accountId,
      idempotencyKey,
    );
    assert.equal(replay.checkoutAttemptId, started.checkoutAttemptId);
    assert.equal(replay.orderId, null);
    assert.equal(replay.status, "CREATED");
    attemptIds.push(started.checkoutAttemptId);
    assert.equal(started.orderId, null);
    assert.equal(started.status, "CREATED");
    assert.equal(await prisma.checkoutPaymentAttempt.count({ where: { userId: fixture.userId } }), 1);
    const file = await makeReceipt(label);
    const submitted = await submitBankTransferCheckoutReceipt(
      fixture.userId,
      started.checkoutAttemptId,
      file,
      "CI receipt " + label,
    );
    submissionIds.push(submitted.id);
    return { attemptId: started.checkoutAttemptId, submissionId: submitted.id };
  };

  try {
    const [admin, shipping, account] = await Promise.all([
      prisma.user.create({
        data: {
          username: "ci-bank-checkout-admin-" + suffix,
          passwordHash: "ci-only-not-a-real-password",
          role: "ADMIN",
        },
        select: { id: true },
      }),
      prisma.shippingMethod.create({
        data: { name: "CI Bank Checkout Shipping " + suffix, price: 25000, isActive: true },
        select: { id: true },
      }),
      prisma.bankTransferAccount.create({
        data: {
          bankName: "CI Bank",
          accountHolder: "Persoona CI",
          cardNumber: "6037990000000000",
          isActive: true,
          sortOrder: 1,
        },
        select: { id: true },
      }),
    ]);
    adminId = admin.id;
    userIds.push(adminId);
    shippingMethodId = shipping.id;
    accountId = account.id;

    // Before receipt approval, only an encrypted checkout attempt and a private
    // receipt submission may exist. No Order, Payment, stock reservation or cart
    // mutation is allowed.
    const approvedFixture = await createFixture("APPROVED");
    const approved = await createAttemptAndReceipt(approvedFixture, "approved");
    const [ordersBefore, paymentsBefore, productBefore, colorBefore, cartBefore] = await Promise.all([
      prisma.order.count({ where: { userId: approvedFixture.userId } }),
      prisma.payment.count({ where: { checkoutAttemptId: approved.attemptId } }),
      prisma.product.findUnique({ where: { id: approvedFixture.productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId: approvedFixture.productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.cartItem.count({ where: { cartId: approvedFixture.cartId } }),
    ]);
    assert.equal(ordersBefore, 0);
    assert.equal(paymentsBefore, 0);
    assert.equal(productBefore.count, approvedFixture.stock);
    assert.equal(colorBefore.count, approvedFixture.stock);
    assert.equal(cartBefore, 1);

    const [statusBefore, wrongOwner] = await Promise.all([
      getBankTransferCheckoutStatus(approvedFixture.userId, approved.attemptId),
      getBankTransferCheckoutStatus(userIds[0], approved.attemptId).catch((error) => error),
    ]);
    assert.equal(statusBefore.paymentStatus, "REQUESTED");
    assert.equal(statusBefore.orderId, null);
    assert.equal(wrongOwner?.status, 404, "Checkout status must be owner-restricted.");

    // Two administrator retries may race. Both should observe the same
    // terminal result without duplicating an order or inventory deduction.
    const [approvedResult, duplicateApproval] = await Promise.all([
      reviewBankTransferCheckout(approved.submissionId, "APPROVE", "", adminId),
      reviewBankTransferCheckout(approved.submissionId, "APPROVE", "", adminId),
    ]);
    assert.equal(approvedResult.paymentStatus, "PAID");
    assert.equal(duplicateApproval.paymentStatus, "PAID");
    assert.ok(approvedResult.orderId);
    assert.equal(duplicateApproval.orderId, approvedResult.orderId);
    orderIds.push(approvedResult.orderId);

    const [ordersAfter, paymentAfter, attemptAfter, submissionAfter, productAfter, colorAfter, cartAfter] = await Promise.all([
      prisma.order.findMany({ where: { userId: approvedFixture.userId }, select: { id: true, status: true } }),
      prisma.payment.findUnique({
        where: { checkoutAttemptId: approved.attemptId },
        select: { id: true, status: true, orderId: true, provider: true },
      }),
      prisma.checkoutPaymentAttempt.findUnique({
        where: { id: approved.attemptId },
        select: { status: true, verifiedAt: true },
      }),
      prisma.bankTransferCheckoutSubmission.findUnique({
        where: { id: approved.submissionId },
        select: { status: true, reviewedAt: true },
      }),
      prisma.product.findUnique({ where: { id: approvedFixture.productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId: approvedFixture.productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.cartItem.count({ where: { cartId: approvedFixture.cartId } }),
    ]);
    assert.equal(ordersAfter.length, 1);
    assert.equal(ordersAfter[0].status, "PAID");
    assert.equal(paymentAfter.status, "PAID");
    assert.equal(paymentAfter.provider, "BANK_TRANSFER");
    assert.equal(paymentAfter.orderId, approvedResult.orderId);
    assert.equal(attemptAfter.status, "PAID");
    assert.ok(attemptAfter.verifiedAt);
    assert.equal(submissionAfter.status, "APPROVED");
    assert.ok(submissionAfter.reviewedAt);
    assert.equal(productAfter.count, approvedFixture.stock - approvedFixture.quantity);
    assert.equal(colorAfter.count, approvedFixture.stock - approvedFixture.quantity);
    assert.equal(cartAfter, 0);
    assert.equal(await prisma.payment.count({ where: { checkoutAttemptId: approved.attemptId } }), 1);

    // A rejected receipt remains on the same checkout attempt. The customer may
    // upload a replacement without creating a second attempt/order.
    const retryFixture = await createFixture("RETRY");
    const retry = await createAttemptAndReceipt(retryFixture, "rejected");
    const oldReceiptPath = receiptPaths[receiptPaths.length - 1];
    const rejected = await reviewBankTransferCheckout(
      retry.submissionId,
      "REJECT",
      "رسید ناخوانا است",
      adminId,
    );
    assert.equal(rejected.paymentStatus, "REJECTED");
    const rejectedAttempt = await prisma.checkoutPaymentAttempt.findUnique({
      where: { id: retry.attemptId },
      select: { status: true },
    });
    assert.equal(rejectedAttempt.status, "FAILED");

    const replacement = await makeReceipt("replacement");
    const resent = await submitBankTransferCheckoutReceipt(
      retryFixture.userId,
      retry.attemptId,
      replacement,
      "CI replacement receipt",
    );
    assert.equal(resent.id, retry.submissionId);
    assert.equal(resent.status, "PENDING");
    await assert.rejects(fs.access(oldReceiptPath));
    const retryApproval = await reviewBankTransferCheckout(
      retry.submissionId,
      "APPROVE",
      "",
      adminId,
    );
    assert.equal(retryApproval.paymentStatus, "PAID");
    orderIds.push(retryApproval.orderId);
    assert.equal(await prisma.checkoutPaymentAttempt.count({ where: { id: retry.attemptId } }), 1);
    assert.equal(await prisma.payment.count({ where: { checkoutAttemptId: retry.attemptId } }), 1);

    // An approved receipt with insufficient stock must not create an order or
    // decrement inventory. It must remain visible for manual reconciliation.
    const stockFixture = await createFixture("STOCK", { stock: 1, quantity: 2 });
    const stockAttempt = await createAttemptAndReceipt(stockFixture, "stock");
    const stockResult = await reviewBankTransferCheckout(
      stockAttempt.submissionId,
      "APPROVE",
      "",
      adminId,
    );
    assert.equal(stockResult.paymentStatus, "NEEDS_REVIEW");
    assert.equal(stockResult.orderId, null);
    const [stockOrderCount, stockPaymentCount, stockAttemptRow, stockSubmission, productStock, colorStock, stockCartCount] = await Promise.all([
      prisma.order.count({ where: { userId: stockFixture.userId } }),
      prisma.payment.count({ where: { checkoutAttemptId: stockAttempt.attemptId } }),
      prisma.checkoutPaymentAttempt.findUnique({ where: { id: stockAttempt.attemptId }, select: { status: true } }),
      prisma.bankTransferCheckoutSubmission.findUnique({ where: { id: stockAttempt.submissionId }, select: { status: true } }),
      prisma.product.findUnique({ where: { id: stockFixture.productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId: stockFixture.productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.cartItem.count({ where: { cartId: stockFixture.cartId } }),
    ]);
    assert.equal(stockOrderCount, 0);
    assert.equal(stockPaymentCount, 0);
    assert.equal(stockAttemptRow.status, "NEEDS_REVIEW");
    assert.equal(stockSubmission.status, "APPROVED");
    assert.equal(productStock.count, 1);
    assert.equal(colorStock.count, 1);
    assert.equal(stockCartCount, 1);

    // A customer who never uploads a receipt is expired on their next status
    // read, not only after a background sweep happens to run.
    const expiryFixture = await createFixture("EXPIRY");
    const expiryStarted = await startBankTransferCheckout(
      expiryFixture.userId,
      shippingMethodId,
      accountId,
      crypto.randomUUID(),
    );
    attemptIds.push(expiryStarted.checkoutAttemptId);
    await prisma.checkoutPaymentAttempt.update({
      where: { id: expiryStarted.checkoutAttemptId },
      data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) },
    });
    const expiredStatus = await getBankTransferCheckoutStatus(expiryFixture.userId, expiryStarted.checkoutAttemptId);
    assert.equal(expiredStatus.paymentStatus, "FAILED");
    assert.equal(await prisma.order.count({ where: { userId: expiryFixture.userId } }), 0);
    assert.equal(await prisma.cartItem.count({ where: { cartId: expiryFixture.cartId } }), 1);
    assert.equal(
      await prisma.adminAuditLog.count({
        where: {
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: expiryStarted.checkoutAttemptId,
          action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
        },
      }),
      1,
    );
  } finally {
    const attempts = attemptIds.length
      ? await prisma.checkoutPaymentAttempt.findMany({
          where: { id: { in: attemptIds } },
          select: { id: true, payment: { select: { id: true, orderId: true } }, bankTransferSubmission: { select: { id: true } } },
        })
      : [];
    for (const attempt of attempts) {
      if (attempt.payment?.orderId) orderIds.push(attempt.payment.orderId);
      eventKeys.push(
        "BANK_TRANSFER_CHECKOUT_CREATED:" + attempt.id,
        "BANK_TRANSFER_CHECKOUT_EXPIRED:" + attempt.id,
        "BANK_TRANSFER_CHECKOUT_NEEDS_REVIEW:" + (attempt.bankTransferSubmission?.id ?? ""),
      );
    }
    eventKeys.push(
      ...submissionIds.flatMap((id) => [
        "BANK_TRANSFER_CHECKOUT_APPROVED:" + id,
        "BANK_TRANSFER_CHECKOUT_NEEDS_REVIEW:" + id,
      ]),
    );
    if (submissionIds.length) {
      const prefixes = submissionIds.flatMap((id) => [
        { eventKey: { startsWith: "BANK_TRANSFER_CHECKOUT_RECEIPT:" + id + ":" } },
        { eventKey: { startsWith: "BANK_TRANSFER_CHECKOUT_REJECTED:" + id + ":" } },
      ]);
      const dynamicEvents = await prisma.adminNotificationOutbox.findMany({
        where: { OR: prefixes },
        select: { eventKey: true },
      });
      eventKeys.push(...dynamicEvents.map((event) => event.eventKey));
    }

    if (attemptIds.length) {
      await prisma.bankTransferCheckoutSubmission.deleteMany({ where: { checkoutAttemptId: { in: attemptIds } } });
      await prisma.payment.deleteMany({ where: { checkoutAttemptId: { in: attemptIds } } });
    }
    if (orderIds.length) {
      await prisma.adminNotification.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: orderIds.map((id) => "ORDER_CREATED:" + id) } } });
    }
    if (eventKeys.length) {
      await prisma.adminNotification.deleteMany({ where: { eventKey: { in: eventKeys } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: eventKeys } } });
    }
    if (userIds.length || attemptIds.length || submissionIds.length || orderIds.length) {
      await prisma.adminAuditLog.deleteMany({
        where: {
          OR: [
            ...(userIds.length ? [{ adminId: { in: userIds } }] : []),
            ...(attemptIds.length ? [{ targetType: "CHECKOUT_PAYMENT_ATTEMPT", targetId: { in: attemptIds } }] : []),
            ...(submissionIds.length ? [{ targetType: "BANK_TRANSFER_CHECKOUT_SUBMISSION", targetId: { in: submissionIds } }] : []),
            ...(orderIds.length ? [{ orderId: { in: orderIds } }] : []),
          ],
        },
      });
    }
    if (attemptIds.length) await prisma.checkoutPaymentAttempt.deleteMany({ where: { id: { in: attemptIds } } });
    if (orderIds.length) await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    if (receiptPaths.length) await Promise.all(receiptPaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
    if (userIds.length) {
      await prisma.cart.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userAddress.deleteMany({ where: { userId: { in: userIds } } });
    }
    if (accountId) await prisma.bankTransferAccount.deleteMany({ where: { id: accountId } });
    if (shippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    if (productIds.length) await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
