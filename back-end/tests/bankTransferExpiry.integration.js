import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL expires unsubmitted bank transfers after 15 minutes and restores cart and stock exactly once", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { expireUnsubmittedBankTransfers }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/bankTransfer.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  let userId;
  let productId;
  let orderId;
  let paymentId;

  try {
    const user = await prisma.user.create({
      data: { username: `ci-bank-expiry-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "USER" },
      select: { id: true },
    });
    userId = user.id;

    const product = await prisma.product.create({
      data: {
        productCode: `CI-BANK-EXPIRY-${suffix}`,
        title: "CI bank transfer expiry product",
        brand: "Persoona CI",
        count: 0,
        price: 100000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    await prisma.productColorStock.create({
      data: { productId, color: "Black", count: 0 },
    });
    const cart = await prisma.cart.create({
      data: { userId },
      select: { id: true },
    });

    const order = await prisma.order.create({
      data: {
        userId,
        status: "PENDING",
        totalAmount: 200000n,
        shippingCost: 0n,
        items: {
          create: [{
            productId,
            productCode: `CI-BANK-EXPIRY-${suffix}`,
            title: "CI bank transfer expiry product",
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

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "BANK_TRANSFER",
        status: "CREATED",
        amountRial: 2000000,
        createdAt: new Date(Date.now() - 16 * 60 * 1000),
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const firstRun = await expireUnsubmittedBankTransfers();
    assert.ok(firstRun.expiredCount >= 1);

    const [expiredOrder, expiredPayment, restoredCart, restoredProduct, restoredColor] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { status: true, stockReleasedAt: true, cancellationReason: true } }),
      prisma.payment.findUnique({ where: { id: paymentId }, select: { status: true } }),
      prisma.cartItem.findUnique({ where: { cartId_productId_color: { cartId: cart.id, productId, color: "Black" } }, select: { quantity: true } }),
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
    ]);

    assert.equal(expiredOrder.status, "CANCELLED");
    assert.ok(expiredOrder.stockReleasedAt);
    assert.match(expiredOrder.cancellationReason, /۱۵ دقیقه‌ای/);
    assert.equal(expiredPayment.status, "FAILED");
    assert.equal(restoredCart.quantity, 2, "The original quantity must be returned to the customer's cart.");
    assert.equal(restoredProduct.count, 2, "Reserved product stock must be released exactly once.");
    assert.equal(restoredColor.count, 2, "Reserved color stock must be released exactly once.");

    await expireUnsubmittedBankTransfers();
    const [cartAfterReplay, productAfterReplay, colorAfterReplay] = await Promise.all([
      prisma.cartItem.findUnique({ where: { cartId_productId_color: { cartId: cart.id, productId, color: "Black" } }, select: { quantity: true } }),
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
    ]);
    assert.equal(cartAfterReplay.quantity, 2, "A repeated expiration run must not duplicate cart items.");
    assert.equal(productAfterReplay.count, 2, "A repeated expiration run must not release stock twice.");
    assert.equal(colorAfterReplay.count, 2, "A repeated expiration run must not release color stock twice.");
  } finally {
    if (paymentId) await prisma.payment.deleteMany({ where: { id: paymentId } });
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    if (userId) {
      await prisma.cart.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$disconnect();
  }
});
