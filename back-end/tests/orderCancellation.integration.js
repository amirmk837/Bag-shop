import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL order cancellation enforces payment guards, releases stock once, audits reasons, and safely reactivates", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { updateAdminOrderStatus }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/adminOrder.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  const createdOrderIds = [];
  const createdProductIds = [];
  const createdPaymentIds = [];
  const outboxEventKeys = [];
  let adminId;

  const createOrderFixture = async (label) => {
    const productCode = `CI-CANCEL-${label}-${suffix}`;
    const product = await prisma.product.create({
      data: {
        productCode,
        title: `CI cancellation ${label}`,
        brand: "Persoona CI",
        count: 0,
        price: 125000n,
        images: [],
      },
      select: { id: true },
    });
    createdProductIds.push(product.id);
    await prisma.productColorStock.create({
      data: { productId: product.id, color: "Black", count: 0 },
    });

    const order = await prisma.order.create({
      data: {
        status: "PENDING",
        totalAmount: 125000n,
        shippingCost: 0n,
        items: {
          create: [{
            productId: product.id,
            productCode,
            title: `CI cancellation ${label}`,
            color: "Black",
            unitPrice: 125000n,
            quantity: 1,
            subtotal: 125000n,
          }],
        },
      },
      select: { id: true },
    });
    createdOrderIds.push(order.id);
    return { orderId: order.id, productId: product.id };
  };

  const createPayment = async (orderId, provider, status, createdAt = new Date()) => {
    const payment = await prisma.payment.create({
      data: { orderId, provider, status, amountRial: 1250000, createdAt },
      select: { id: true },
    });
    createdPaymentIds.push(payment.id);
    return payment.id;
  };

  const readInventory = async (productId) => {
    const [product, color] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "Black" } },
        select: { count: true },
      }),
    ]);
    return { product: product.count, color: color.count };
  };

  try {
    const admin = await prisma.user.create({
      data: { username: `ci-cancel-admin-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN" },
      select: { id: true },
    });
    adminId = admin.id;

    // Invalid cancellation reasons must fail before changing order or stock.
    const normal = await createOrderFixture("normal");
    await prisma.product.update({ where: { id: normal.productId }, data: { count: 1 } });
    await prisma.productColorStock.update({
      where: { productId_color: { productId: normal.productId, color: "Black" } },
      data: { count: 1 },
    });
    await assert.rejects(
      updateAdminOrderStatus(normal.orderId, "CANCELLED", adminId, "bad"),
      (error) => error?.status === 400,
    );
    assert.deepEqual(await readInventory(normal.productId), { product: 1, color: 1 });

    // Concurrent cancellation attempts must converge on one stock release and one audit event.
    const attempts = await Promise.allSettled([
      updateAdminOrderStatus(normal.orderId, "CANCELLED", adminId, "Customer requested cancellation"),
      updateAdminOrderStatus(normal.orderId, "CANCELLED", adminId, "Duplicate cancellation attempt"),
    ]);
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(attempts.filter((result) => result.status === "rejected").length, 1);
    const [cancelled, releasedInventory, cancelAudits] = await Promise.all([
      prisma.order.findUnique({
        where: { id: normal.orderId },
        select: { status: true, cancellationReason: true, stockReleasedAt: true },
      }),
      readInventory(normal.productId),
      prisma.adminAuditLog.findMany({
        where: { orderId: normal.orderId, action: "ORDER_STATUS_CHANGED" },
        select: { details: true },
      }),
    ]);
    assert.equal(cancelled.status, "CANCELLED");
    const winningReason = cancelled.cancellationReason;
    assert.ok(
      ["Customer requested cancellation", "Duplicate cancellation attempt"].includes(winningReason),
      "The successful concurrent cancellation must persist one of the submitted reasons.",
    );
    assert.ok(cancelled.stockReleasedAt);
    assert.deepEqual(releasedInventory, { product: 2, color: 2 });
    assert.equal(cancelAudits.length, 1);
    assert.equal(cancelAudits[0].details.cancellationReason, winningReason);

    // Reactivation reserves the same stock again, clears the cancellation reason,
    // and a repeated reactivation cannot reserve a second time.
    await updateAdminOrderStatus(normal.orderId, "PENDING", adminId);
    const [reactivated, reservedInventory] = await Promise.all([
      prisma.order.findUnique({
        where: { id: normal.orderId },
        select: { status: true, cancellationReason: true, stockReleasedAt: true },
      }),
      readInventory(normal.productId),
    ]);
    assert.equal(reactivated.status, "PENDING");
    assert.equal(reactivated.cancellationReason, null);
    assert.equal(reactivated.stockReleasedAt, null);
    assert.deepEqual(reservedInventory, { product: 1, color: 1 });
    await assert.rejects(
      updateAdminOrderStatus(normal.orderId, "PENDING", adminId),
      (error) => error?.status === 400,
    );
    assert.deepEqual(await readInventory(normal.productId), { product: 1, color: 1 });

    // A paid order must never be cancelled or have its stock released without a refund flow.
    const paid = await createOrderFixture("paid");
    await prisma.product.update({ where: { id: paid.productId }, data: { count: 1 } });
    await prisma.productColorStock.update({
      where: { productId_color: { productId: paid.productId, color: "Black" } },
      data: { count: 1 },
    });
    await createPayment(paid.orderId, "ZARINPAL", "PAID");
    await assert.rejects(
      updateAdminOrderStatus(paid.orderId, "CANCELLED", adminId, "Paid order cancellation attempt"),
      (error) => error?.status === 409,
    );
    await assert.rejects(
      updateAdminOrderStatus(paid.orderId, "CANCELLED", adminId, "Forced paid order cancellation attempt", true),
      (error) => error?.status === 409,
      "forceOverride must not bypass the successful-payment cancellation guard.",
    );
    const paidState = await prisma.order.findUnique({
      where: { id: paid.orderId },
      select: { status: true, stockReleasedAt: true },
    });
    assert.equal(paidState.status, "PENDING");
    assert.equal(paidState.stockReleasedAt, null);
    assert.deepEqual(await readInventory(paid.productId), { product: 1, color: 1 });

    // A requested online payment is unresolved and must block cancellation.
    const requested = await createOrderFixture("requested");
    await prisma.product.update({ where: { id: requested.productId }, data: { count: 1 } });
    await prisma.productColorStock.update({
      where: { productId_color: { productId: requested.productId, color: "Black" } },
      data: { count: 1 },
    });
    await createPayment(requested.orderId, "ZARINPAL", "REQUESTED");
    await assert.rejects(
      updateAdminOrderStatus(requested.orderId, "CANCELLED", adminId, "Requested payment cancellation attempt"),
      (error) => error?.status === 409,
    );
    await assert.rejects(
      updateAdminOrderStatus(requested.orderId, "CANCELLED", adminId, "Forced requested-payment cancellation attempt", true),
      (error) => error?.status === 409,
      "forceOverride must not bypass the in-flight provider payment guard.",
    );
    assert.deepEqual(await readInventory(requested.productId), { product: 1, color: 1 });

    // A bank transfer under review must also block cancellation.
    const review = await createOrderFixture("review");
    await prisma.product.update({ where: { id: review.productId }, data: { count: 1 } });
    await prisma.productColorStock.update({
      where: { productId_color: { productId: review.productId, color: "Black" } },
      data: { count: 1 },
    });
    await createPayment(review.orderId, "BANK_TRANSFER", "UNDER_REVIEW");
    await assert.rejects(
      updateAdminOrderStatus(review.orderId, "CANCELLED", adminId, "Receipt review cancellation attempt"),
      (error) => error?.status === 409,
    );
    await assert.rejects(
      updateAdminOrderStatus(review.orderId, "CANCELLED", adminId, "Forced transfer-review cancellation attempt", true),
      (error) => error?.status === 409,
      "forceOverride must not bypass the bank-transfer review guard.",
    );
    assert.deepEqual(await readInventory(review.productId), { product: 1, color: 1 });

    // An unsubmitted bank transfer older than 15 minutes may be expired atomically
    // with cancellation; the payment failure, stock release and audit must all commit.
    const abandoned = await createOrderFixture("abandoned-transfer");
    await prisma.product.update({ where: { id: abandoned.productId }, data: { count: 1 } });
    await prisma.productColorStock.update({
      where: { productId_color: { productId: abandoned.productId, color: "Black" } },
      data: { count: 1 },
    });
    const abandonedPaymentId = await createPayment(
      abandoned.orderId,
      "BANK_TRANSFER",
      "CREATED",
      new Date(Date.now() - 16 * 60 * 1000),
    );
    const expiryEventKey = "BANK_TRANSFER_EXPIRED_UNSUBMITTED:" + abandonedPaymentId;
    outboxEventKeys.push(expiryEventKey);
    await updateAdminOrderStatus(
      abandoned.orderId,
      "CANCELLED",
      adminId,
      "Customer abandoned bank transfer",
    );
    const [expiredPayment, abandonedOrder, releasedAbandonedInventory, expiryAudits, expiryOutboxEvent] = await Promise.all([
      prisma.payment.findUnique({ where: { id: abandonedPaymentId }, select: { status: true } }),
      prisma.order.findUnique({
        where: { id: abandoned.orderId },
        select: { status: true, cancellationReason: true, stockReleasedAt: true },
      }),
      readInventory(abandoned.productId),
      prisma.adminAuditLog.count({
        where: {
          orderId: abandoned.orderId,
          action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
        },
      }),
      prisma.adminNotificationOutbox.findUnique({
        where: { eventKey: expiryEventKey },
        select: { eventKey: true, eventType: true, payload: true },
      }),
    ]);
    assert.equal(expiredPayment.status, "FAILED");
    assert.equal(abandonedOrder.status, "CANCELLED");
    assert.equal(abandonedOrder.cancellationReason, "Customer abandoned bank transfer");
    assert.ok(abandonedOrder.stockReleasedAt);
    assert.deepEqual(releasedAbandonedInventory, { product: 2, color: 2 });
    assert.equal(expiryAudits, 1);
    assert.ok(expiryOutboxEvent, "Expired unsubmitted bank transfer must enqueue an admin notification in the same transaction.");
    assert.equal(expiryOutboxEvent.eventType, "PAYMENT_FAILED");
    assert.equal(expiryOutboxEvent.payload.paymentId, abandonedPaymentId);
    assert.equal(expiryOutboxEvent.payload.orderId, abandoned.orderId);
  } finally {
    if (outboxEventKeys.length) {
      await prisma.adminNotification.deleteMany({ where: { eventKey: { in: outboxEventKeys } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: outboxEventKeys } } });
    }
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
    }
    if (createdOrderIds.length) {
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdProductIds.length) {
      await prisma.product.deleteMany({ where: { id: { in: createdProductIds } } });
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }
});
