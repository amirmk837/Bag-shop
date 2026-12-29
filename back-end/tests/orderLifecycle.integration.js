import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL order archive/restore is atomic, idempotent under races, and reconciles stock exactly once", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { archiveAdminOrder, restoreAdminOrder }, { updateAdminOrderStatus, updateAdminOrderShipping }, { dispatchAdminNotificationOutboxBatch }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/orderLifecycle.service.js"),
    import("../src/services/adminOrder.service.js"),
    import("../src/services/adminNotificationOutbox.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  let adminId;
  let productId;
  let orderId;
  let expiredTransferOrderId;
  let expiredTransferPaymentId;

  try {
    const admin = await prisma.user.create({
      data: { username: `ci-admin-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN" },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `CI-LIFECYCLE-${suffix}`,
        title: "CI lifecycle product",
        brand: "Persoona CI",
        count: 2,
        price: 100000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;
    await prisma.productColorStock.create({
      data: { productId, color: "Black", count: 2 },
    });

    const order = await prisma.order.create({
      data: {
        status: "PENDING",
        totalAmount: 200000n,
        shippingCost: 0n,
        items: {
          create: [{
            productId,
            productCode: `CI-LIFECYCLE-${suffix}`,
            title: "CI lifecycle product",
            color: "Black",
            unitPrice: 100000n,
            quantity: 2,
            subtotal: 200000n,
          }],
        },
      },
      select: { id: true },
    });
    orderId = order.id;

    const archiveAttempts = await Promise.allSettled([
      archiveAdminOrder(orderId, { reason: "CI atomic archive test", returnStock: true }, adminId),
      archiveAdminOrder(orderId, { reason: "CI concurrent archive test", returnStock: true }, adminId),
    ]);
    assert.equal(archiveAttempts.filter((result) => result.status === "fulfilled").length, 1, "Exactly one concurrent archive may succeed.");
    assert.equal(archiveAttempts.filter((result) => result.status === "rejected").length, 1, "The competing archive must be rejected.");

    const [archived, releasedProduct, releasedColor, archiveAudits] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { archivedAt: true, stockReleasedAt: true } }),
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "ORDER_ARCHIVED" } }),
    ]);
    assert.ok(archived.archivedAt);
    assert.ok(archived.stockReleasedAt);
    assert.equal(releasedProduct.count, 4, "Archive must release the two reserved product units exactly once.");
    assert.equal(releasedColor.count, 4, "Archive must release the two reserved color units exactly once.");
    assert.equal(archiveAudits, 1, "Only the winning archive should create an audit event.");

    await restoreAdminOrder(orderId, adminId);
    const [restored, reservedProduct, reservedColor, restoreAudits] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { archivedAt: true, stockReleasedAt: true } }),
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "ORDER_RESTORED" } }),
    ]);
    assert.equal(restored.archivedAt, null);
    assert.equal(restored.stockReleasedAt, null);
    assert.equal(reservedProduct.count, 2, "Restore must reserve the same two units again.");
    assert.equal(reservedColor.count, 2, "Restore must reserve the same two color units again.");
    assert.equal(restoreAudits, 1);

    await assert.rejects(
      restoreAdminOrder(orderId, adminId),
      (error) => error?.status === 409,
      "A second restore must not reserve stock again.",
    );
    const finalProduct = await prisma.product.findUnique({ where: { id: productId }, select: { count: true } });
    assert.equal(finalProduct.count, 2, "Repeated restore attempts must not alter stock.");

    await prisma.order.update({ where: { id: orderId }, data: { status: "PAID" } });
    await updateAdminOrderStatus(orderId, "CONFIRMED", adminId);
    const statusAudit = await prisma.adminAuditLog.findFirst({
      where: { orderId, action: "ORDER_STATUS_CHANGED" },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    await dispatchAdminNotificationOutboxBatch({
      db: prisma, workerId: "order-lifecycle-test", eventKey: "ORDER_STATUS_CHANGED:" + statusAudit.id,
    });
    const statusNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, orderId, eventKey: { startsWith: "ORDER_STATUS_CHANGED:" } },
      select: { id: true },
    });
    assert.equal(statusNotifications.length, 1, "An order status transition must notify admins once.");

    await updateAdminOrderShipping(orderId, {
      shippingMethod: "CI carrier",
      trackingCode: "CI-TRACK-1234",
    }, adminId);
    const shippingAudit = await prisma.adminAuditLog.findFirst({
      where: { orderId, action: "ORDER_SHIPPING_UPDATED" },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    await dispatchAdminNotificationOutboxBatch({
      db: prisma, workerId: "order-lifecycle-test", eventKey: "ORDER_SHIPPING_UPDATED:" + shippingAudit.id,
    });
    const shippingNotifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, orderId, eventKey: { startsWith: "ORDER_SHIPPING_UPDATED:" } },
      select: { id: true },
    });
    assert.equal(shippingNotifications.length, 1, "An order shipping update must notify admins once.");

    // A real cancellation with reserved product/color inventory must release stock exactly once,
    // even when two administrators attempt the same transition concurrently.
    const cancellationAttempts = await Promise.allSettled([
      updateAdminOrderStatus(orderId, "CANCELLED", adminId, "CI exact-once cancellation stock test"),
      updateAdminOrderStatus(orderId, "CANCELLED", adminId, "CI competing cancellation attempt"),
    ]);
    assert.equal(cancellationAttempts.filter((result) => result.status === "fulfilled").length, 1,
      "Exactly one concurrent cancellation may succeed.");
    assert.equal(cancellationAttempts.filter((result) => result.status === "rejected").length, 1,
      "The competing cancellation must be rejected.");
    const [cancelledOrder, cancelledProduct, cancelledColor, cancellationAudits] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { status: true, stockReleasedAt: true, cancellationReason: true } }),
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "ORDER_STATUS_CHANGED", details: { path: ["to"], equals: "CANCELLED" } } }),
    ]);
    assert.equal(cancelledOrder.status, "CANCELLED");
    assert.ok(cancelledOrder.stockReleasedAt);
    assert.ok(cancelledOrder.cancellationReason);
    assert.equal(cancelledProduct.count, 4, "Cancellation must release the reserved product units exactly once.");
    assert.equal(cancelledColor.count, 4, "Cancellation must release the reserved color units exactly once.");
    assert.equal(cancellationAudits, 1, "Only the winning cancellation may create an audit event.");
    const cancellationAudit = await prisma.adminAuditLog.findFirst({
      where: { orderId, action: "ORDER_STATUS_CHANGED", details: { path: ["to"], equals: "CANCELLED" } },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    const cancellationEventKey = "ORDER_STATUS_CHANGED:" + cancellationAudit.id;
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "order-cancellation-stock-test", eventKey: cancellationEventKey });
    assert.equal(await prisma.adminNotificationOutbox.count({ where: { eventKey: cancellationEventKey, deliveredAt: { not: null } } }), 1,
      "The winning cancellation must enqueue and deliver one durable admin notification.");

    // Cancelling an order with an abandoned, unsubmitted bank transfer must
    // expire the payment and enqueue its dedicated notification atomically.
    const expiredTransferOrder = await prisma.order.create({
      data: { status: "PENDING", totalAmount: 125000n, shippingCost: 0n },
      select: { id: true },
    });
    expiredTransferOrderId = expiredTransferOrder.id;
    const expiredTransferPayment = await prisma.payment.create({
      data: {
        orderId: expiredTransferOrderId,
        provider: "BANK_TRANSFER",
        status: "CREATED",
        amountRial: 1250000,
        createdAt: new Date(Date.now() - 16 * 60 * 1000),
      },
      select: { id: true },
    });
    expiredTransferPaymentId = expiredTransferPayment.id;

    await updateAdminOrderStatus(
      expiredTransferOrderId,
      "CANCELLED",
      adminId,
      "سفارش به دلیل عدم ارسال رسید کارت‌به‌کارت لغو شد",
    );
    const [expiredPayment, expiryAudit] = await Promise.all([
      prisma.payment.findUnique({ where: { id: expiredTransferPaymentId }, select: { status: true } }),
      prisma.adminAuditLog.findFirst({
        where: { orderId: expiredTransferOrderId, action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED" },
        select: { id: true },
      }),
    ]);
    assert.equal(expiredPayment.status, "FAILED", "An abandoned bank transfer must be expired before order cancellation.");
    assert.ok(expiryAudit, "The payment expiry must be audited.");

    const expiryEventKey = "BANK_TRANSFER_EXPIRED_UNSUBMITTED:" + expiredTransferPaymentId;
    await dispatchAdminNotificationOutboxBatch({
      db: prisma, workerId: "order-lifecycle-expiry-test", eventKey: expiryEventKey,
    });
    const [expiryOutbox, expiryNotifications] = await Promise.all([
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: expiryEventKey }, select: { deliveredAt: true } }),
      prisma.adminNotification.findMany({
        where: { recipientAdminId: adminId, eventKey: expiryEventKey },
        select: { id: true },
      }),
    ]);
    assert.ok(expiryOutbox?.deliveredAt, "The payment-expiry outbox event must be delivered.");
    assert.equal(expiryNotifications.length, 1, "The admin cancellation path must notify once about payment expiry.");
  } finally {
    if (expiredTransferPaymentId) await prisma.payment.deleteMany({ where: { id: expiredTransferPaymentId } });
    if (expiredTransferOrderId) await prisma.order.deleteMany({ where: { id: expiredTransferOrderId } });
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } });
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }
});
