import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL checkout-to-payment-to-archive flow reserves and releases stock exactly once", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [
    { default: prisma },
    { createCustomerOrder },
    { handleZarinpalCallback },
    { archiveAdminOrder },
  ] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
    import("../src/services/paymentCallback.service.js"),
    import("../src/services/orderLifecycle.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  const username = `ci-e2e-customer-${suffix}`;
  const adminUsername = `ci-e2e-admin-${suffix}`;
  const productCode = `CI-E2E-${suffix}`;
  const shippingName = `CI E2E Shipping ${suffix}`;
  let customerId;
  let adminId;
  let productId;
  let shippingMethodId;
  let orderId;
  let paymentId;

  try {
    const [customer, admin, product, shippingMethod] = await Promise.all([
      prisma.user.create({
        data: { username, passwordHash: "ci-only-not-a-real-password", role: "USER" },
        select: { id: true },
      }),
      prisma.user.create({
        data: { username: adminUsername, passwordHash: "ci-only-not-a-real-password", role: "ADMIN" },
        select: { id: true },
      }),
      prisma.product.create({
        data: {
          productCode,
          title: "CI checkout-to-payment product",
          brand: "Persoona CI",
          count: 5,
          price: 250000n,
          images: [],
        },
        select: { id: true },
      }),
      prisma.shippingMethod.create({
        data: { name: shippingName, price: 35000, isActive: true },
        select: { id: true },
      }),
    ]);
    customerId = customer.id;
    adminId = admin.id;
    productId = product.id;
    shippingMethodId = shippingMethod.id;

    await Promise.all([
      prisma.userAddress.create({
        data: {
          userId: customerId,
          recipientName: "CI Customer",
          recipientPhone: "09120000000",
          province: "تهران",
          city: "تهران",
          addressLine: "CI disposable test address",
          postalCode: "1111111111",
          plateNumber: "1",
          unitNumber: "2",
        },
      }),
      prisma.productColorStock.create({
        data: { productId, color: "Black", count: 5 },
      }),
    ]);

    const cart = await prisma.cart.create({
      data: {
        userId: customerId,
        items: {
          create: [{ productId, quantity: 2, color: "Black" }],
        },
      },
      select: { id: true },
    });

    // Exercise the real customer checkout service: it calculates the total,
    // reserves product/color stock, snapshots shipping details, and clears cart.
    const order = await createCustomerOrder(customerId, shippingMethodId);
    orderId = order.id;
    assert.equal(order.status, "PENDING");
    assert.equal(Number(order.totalAmount), 535000);
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 2);
    assert.equal(order.items[0].unitPrice, 250000n);

    const [reservedProduct, reservedColor, clearedCart] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.cartItem.count({ where: { cartId: cart.id } }),
    ]);
    assert.equal(reservedProduct.count, 3, "Checkout must reserve two product units.");
    assert.equal(reservedColor.count, 3, "Checkout must reserve two color units.");
    assert.equal(clearedCart, 0, "Successful checkout must clear the cart.");

    // Create a CI-only REQUESTED payment and inject a deterministic gateway
    // verifier. No network request, merchant secret, or real gateway is used.
    const authority = `CI-E2E-AUTHORITY-${suffix}`;
    const referenceId = `CI-E2E-REF-${suffix}`;
    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 5350000,
        authority,
        merchantIdSnapshot: "ci-only-merchant-snapshot",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    let verifyCalls = 0;
    const verified = await handleZarinpalCallback({
      authority,
      callbackStatus: "OK",
      verifyPayment: async ({ merchantId, amountRial, authority: verifiedAuthority }) => {
        verifyCalls += 1;
        assert.equal(merchantId, "ci-only-merchant-snapshot");
        assert.equal(amountRial, 5350000);
        assert.equal(verifiedAuthority, authority);
        return { code: 100, refId: referenceId };
      },
    });
    assert.equal(verified.status, "success");
    assert.equal(verified.orderId, orderId);
    assert.equal(verifyCalls, 1);

    // Replayed callback must be idempotent and must not contact the verifier.
    const replay = await handleZarinpalCallback({
      authority,
      callbackStatus: "OK",
      verifyPayment: async () => {
        verifyCalls += 1;
        throw new Error("A paid callback must not call Verify again.");
      },
    });
    assert.equal(replay.status, "success");
    assert.equal(replay.referenceId, referenceId);
    assert.equal(verifyCalls, 1);

    const [paidOrder, paidPayment] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { status: true, stockReleasedAt: true } }),
      prisma.payment.findUnique({ where: { id: paymentId }, select: { status: true, refId: true, verifiedAt: true } }),
    ]);
    assert.equal(paidOrder.status, "PAID");
    assert.equal(paidOrder.stockReleasedAt, null);
    assert.equal(paidPayment.status, "PAID");
    assert.equal(paidPayment.refId, referenceId);
    assert.ok(paidPayment.verifiedAt);

    // Archive a paid, not-yet-shipped order and return its reserved inventory.
    const archived = await archiveAdminOrder(
      orderId,
      { reason: "CI end-to-end inventory reconciliation", returnStock: true },
      adminId,
    );
    assert.ok(archived.archivedAt);
    assert.ok(archived.stockReleasedAt);

    const [restoredProduct, restoredColor, auditCount, finalPayment] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.adminAuditLog.count({ where: { orderId, action: "ORDER_ARCHIVED" } }),
      prisma.payment.findUnique({ where: { id: paymentId }, select: { status: true, refId: true } }),
    ]);
    assert.equal(restoredProduct.count, 5, "Archive must release the reserved product units exactly once.");
    assert.equal(restoredColor.count, 5, "Archive must release the reserved color units exactly once.");
    assert.equal(auditCount, 1, "The archive operation must create exactly one audit event.");
    assert.equal(finalPayment.status, "PAID", "Archiving must preserve the financial payment record.");
    assert.equal(finalPayment.refId, referenceId);

    await assert.rejects(
      archiveAdminOrder(
        orderId,
        { reason: "CI repeated archive attempt", returnStock: true },
        adminId,
      ),
      (error) => error?.status === 409,
      "A repeated archive must not release stock twice.",
    );
    const [afterReplayProduct, afterReplayColor, afterReplayAudits] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.adminAuditLog.count({ where: { orderId, action: "ORDER_ARCHIVED" } }),
    ]);
    assert.equal(afterReplayProduct.count, 5);
    assert.equal(afterReplayColor.count, 5);
    assert.equal(afterReplayAudits, 1);
  } finally {
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } });
      await prisma.payment.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    if (customerId) {
      await prisma.cart.deleteMany({ where: { userId: customerId } });
      await prisma.userAddress.deleteMany({ where: { userId: customerId } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (shippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    if (customerId) await prisma.user.deleteMany({ where: { id: customerId } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }
});
