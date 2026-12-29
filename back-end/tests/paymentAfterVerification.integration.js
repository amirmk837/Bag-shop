import test from "node:test";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("Zarinpal creates no order or stock reservation until successful provider Verify", {
  skip: !enabled,
  timeout: 45000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Restricted to disposable persoona_test.");

  process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 29).toString("base64");
  const [{ default: prisma }, { startCustomerPayment }, { handleZarinpalCallback, reconcileRequestedCheckoutPaymentById }, { encryptPaymentSecret }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/payment.service.js"),
    import("../src/services/paymentCallback.service.js"),
    import("../src/utils/paymentSettings.crypto.js"),
  ]);

  const suffix = crypto.randomUUID();
  const merchantId = "12345678-1234-1234-1234-123456789abc";
  const originalSettings = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
  const originalFetch = globalThis.fetch;
  const userIds = [];
  const productIds = [];
  const shippingIds = [];
  const attemptIds = [];
  const orderIds = [];
  const eventKeys = [];
  const paymentIds = [];
  let adminId = null;

  const makeCheckout = async (label, { stock = 5, quantity = 2 } = {}) => {
    const user = await prisma.user.create({
      data: { username: "ci-post-verify-" + label + "-" + suffix, passwordHash: "ci-only-not-a-real-password", role: "USER" },
      select: { id: true },
    });
    userIds.push(user.id);
    const [product, shipping] = await Promise.all([
      prisma.product.create({
        data: { productCode: "CI-POST-VERIFY-" + label + "-" + suffix, title: "Post verify fixture", brand: "CI", count: stock, price: 100000n, images: [] },
        select: { id: true },
      }),
      prisma.shippingMethod.create({
        data: { name: "CI Post Verify " + label + " " + suffix, price: 25000, isActive: true },
        select: { id: true },
      }),
    ]);
    productIds.push(product.id);
    shippingIds.push(shipping.id);
    await Promise.all([
      prisma.userAddress.create({
        data: { userId: user.id, recipientName: "CI Customer", recipientPhone: "09120000000", province: "تهران", city: "تهران", addressLine: "Disposable checkout address", postalCode: "1111111111" },
      }),
      prisma.productColorStock.create({ data: { productId: product.id, color: "Black", count: stock } }),
    ]);
    const cart = await prisma.cart.create({
      data: { userId: user.id, items: { create: [{ productId: product.id, quantity, color: "Black" }] } },
      select: { id: true },
    });
    return { userId: user.id, productId: product.id, shippingMethodId: shipping.id, cartId: cart.id };
  };

  let gatewayRequest = 0;
  try {
    await prisma.paymentSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1, provider: "ZARINPAL", merchantId: null,
        merchantIdCiphertext: encryptPaymentSecret(merchantId),
        environment: "SANDBOX", callbackUrl: "http://localhost/api/payments/callback", isEnabled: true,
      },
      update: {
        provider: "ZARINPAL", merchantId: null,
        merchantIdCiphertext: encryptPaymentSecret(merchantId),
        environment: "SANDBOX", callbackUrl: "http://localhost/api/payments/callback", isEnabled: true,
      },
    });

    globalThis.fetch = async (url, options) => {
      gatewayRequest += 1;
      assert.match(String(url), /^https:\/\/sandbox\.zarinpal\.com\/pg\/v4\/payment\/request\.json$/);
      const payload = JSON.parse(options.body);
      assert.equal(payload.merchant_id, merchantId);
      assert.equal(payload.amount, 2250000);
      return {
        ok: true,
        json: async () => ({ data: { code: 100, authority: "CI-POST-VERIFY-AUTH-" + gatewayRequest + "-" + suffix } }),
      };
    };

    // Before successful Verify, only a payment attempt may exist.
    const success = await makeCheckout("SUCCESS");
    const started = await startCustomerPayment(success.userId, success.shippingMethodId, crypto.randomUUID());
    attemptIds.push(started.checkoutAttemptId);
    const [beforeOrders, beforeStock, beforeProductStock, beforeCart, beforeAttempt] = await Promise.all([
      prisma.order.count({ where: { userId: success.userId } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId: success.productId, color: "Black" } }, select: { count: true } }),
      prisma.product.findUnique({ where: { id: success.productId }, select: { count: true } }),
      prisma.cartItem.count({ where: { cartId: success.cartId } }),
      prisma.checkoutPaymentAttempt.findUnique({ where: { id: started.checkoutAttemptId }, select: { status: true, authority: true } }),
    ]);
    assert.equal(beforeOrders, 0, "No order must exist before Verify.");
    assert.equal(beforeStock.count, 5, "Color inventory must not be reserved before Verify.");
    assert.equal(beforeProductStock.count, 5, "Product inventory must not be reserved before Verify.");
    assert.equal(beforeCart, 1, "The customer's cart must remain intact before Verify.");
    assert.equal(beforeAttempt.status, "REQUESTED");
    assert.ok(beforeAttempt.authority);

    const verification = async ({ merchantId: suppliedMerchant, amountRial, authority }) => {
      assert.equal(suppliedMerchant, merchantId);
      assert.equal(amountRial, 2250000);
      assert.equal(authority, beforeAttempt.authority);
      return { code: 100, refId: "CI-POST-VERIFY-REF-" + suffix };
    };
    const [first, duplicate] = await Promise.all([
      handleZarinpalCallback({ authority: beforeAttempt.authority, verifyPayment: verification }),
      handleZarinpalCallback({ authority: beforeAttempt.authority, verifyPayment: verification }),
    ]);
    assert.equal(first.status, "success");
    assert.equal(duplicate.status, "success");
    assert.equal(first.orderId, duplicate.orderId);
    orderIds.push(first.orderId);

    const [ordersAfter, payment, stockAfter, productStockAfter, cartAfter, attemptAfter] = await Promise.all([
      prisma.order.findMany({ where: { userId: success.userId }, select: { id: true, status: true, totalAmount: true } }),
      prisma.payment.findUnique({ where: { checkoutAttemptId: started.checkoutAttemptId }, select: { id: true, status: true, refId: true, orderId: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId: success.productId, color: "Black" } }, select: { count: true } }),
      prisma.product.findUnique({ where: { id: success.productId }, select: { count: true } }),
      prisma.cartItem.count({ where: { cartId: success.cartId } }),
      prisma.checkoutPaymentAttempt.findUnique({ where: { id: started.checkoutAttemptId }, select: { status: true, refId: true, verifiedAt: true } }),
    ]);
    assert.equal(ordersAfter.length, 1, "Duplicate callbacks must create exactly one order.");
    assert.equal(ordersAfter[0].status, "PAID");
    assert.equal(payment.status, "PAID");
    paymentIds.push(payment.id);
    assert.equal(payment.orderId, first.orderId);
    assert.equal(payment.refId, "CI-POST-VERIFY-REF-" + suffix);
    assert.equal(stockAfter.count, 3, "Color inventory must be deducted exactly once after Verify.");
    assert.equal(productStockAfter.count, 3, "Product inventory must be deducted exactly once after Verify.");
    assert.equal(cartAfter, 0, "An unchanged cart is cleared only after successful order creation.");
    assert.equal(attemptAfter.status, "PAID");
    assert.ok(attemptAfter.verifiedAt);

    // Definitively failed Verify: no order, no stock change, cart preserved.
    const failed = await makeCheckout("FAILED");
    const failedStart = await startCustomerPayment(failed.userId, failed.shippingMethodId, crypto.randomUUID());
    attemptIds.push(failedStart.checkoutAttemptId);
    const failedAttempt = await prisma.checkoutPaymentAttempt.findUnique({
      where: { id: failedStart.checkoutAttemptId },
      select: { authority: true },
    });
    const failedResult = await handleZarinpalCallback({
      authority: failedAttempt.authority,
      verifyPayment: async () => ({ code: -21, refId: null }),
    });
    assert.equal(failedResult.status, "failed");
    assert.equal(await prisma.order.count({ where: { userId: failed.userId } }), 0);
    assert.equal((await prisma.productColorStock.findUnique({ where: { productId_color: { productId: failed.productId, color: "Black" } }, select: { count: true } })).count, 5);
    assert.equal((await prisma.product.findUnique({ where: { id: failed.productId }, select: { count: true } })).count, 5);
    assert.equal(await prisma.cartItem.count({ where: { cartId: failed.cartId } }), 1);

    // Provider success with insufficient stock is retained for review, not silently lost.
    const stockRace = await makeCheckout("STOCK-RACE", { stock: 1, quantity: 2 });
    const stockStart = await startCustomerPayment(stockRace.userId, stockRace.shippingMethodId, crypto.randomUUID());
    attemptIds.push(stockStart.checkoutAttemptId);
    const stockAttempt = await prisma.checkoutPaymentAttempt.findUnique({
      where: { id: stockStart.checkoutAttemptId }, select: { authority: true },
    });
    const stockResult = await handleZarinpalCallback({
      authority: stockAttempt.authority,
      verifyPayment: async () => ({ code: 100, refId: "CI-POST-VERIFY-STOCK-REF-" + suffix }),
    });
    assert.equal(stockResult.status, "review");
    assert.equal(await prisma.order.count({ where: { userId: stockRace.userId } }), 0);
    assert.equal((await prisma.checkoutPaymentAttempt.findUnique({ where: { id: stockStart.checkoutAttemptId }, select: { status: true } })).status, "NEEDS_REVIEW");
    assert.equal((await prisma.productColorStock.findUnique({ where: { productId_color: { productId: stockRace.productId, color: "Black" } }, select: { count: true } })).count, 1);
    assert.equal((await prisma.product.findUnique({ where: { id: stockRace.productId }, select: { count: true } })).count, 1);
    assert.equal(await prisma.cartItem.count({ where: { cartId: stockRace.cartId } }), 1);

    // Admin reconciliation independently runs the same provider Verify path when
    // the customer callback did not reach the application.
    const admin = await prisma.user.create({
      data: {
        username: "ci-post-verify-admin-" + suffix,
        passwordHash: "ci-only-not-a-real-password",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const adminCheckout = await makeCheckout("ADMIN-VERIFY");
    const adminStart = await startCustomerPayment(adminCheckout.userId, adminCheckout.shippingMethodId, crypto.randomUUID());
    attemptIds.push(adminStart.checkoutAttemptId);
    const adminAttempt = await prisma.checkoutPaymentAttempt.findUnique({
      where: { id: adminStart.checkoutAttemptId },
      select: { authority: true },
    });
    const adminResult = await reconcileRequestedCheckoutPaymentById(
      adminStart.checkoutAttemptId,
      adminId,
      {
        verifyPayment: async ({ merchantId: suppliedMerchant, amountRial, authority }) => {
          assert.equal(suppliedMerchant, merchantId);
          assert.equal(amountRial, 2250000);
          assert.equal(authority, adminAttempt.authority);
          return { code: 100, refId: "CI-POST-VERIFY-ADMIN-REF-" + suffix };
        },
      },
    );
    assert.equal(adminResult.status, "success");
    assert.ok(adminResult.orderId);
    orderIds.push(adminResult.orderId);
    assert.equal(
      await prisma.adminAuditLog.count({
        where: {
          adminId,
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: adminStart.checkoutAttemptId,
          action: "PAYMENT_RECONCILIATION",
        },
      }),
      1,
      "Admin verification must be auditable.",
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (attemptIds.length) {
      const attempts = await prisma.checkoutPaymentAttempt.findMany({
        where: { id: { in: attemptIds } },
        select: { id: true, payment: { select: { id: true, orderId: true } } },
      });
      for (const attempt of attempts) {
        eventKeys.push(
          "CHECKOUT_PAYMENT_REQUESTING:" + attempt.id,
          "CHECKOUT_PAYMENT_REQUESTED:" + attempt.id,
          "CHECKOUT_PAYMENT_FAILED:" + attempt.id,
          "CHECKOUT_PAYMENT_STOCK_REVIEW:" + attempt.id,
        );
        if (attempt.payment?.id) {
          paymentIds.push(attempt.payment.id);
          eventKeys.push("PAYMENT_PAID:" + attempt.payment.id);
        }
        if (attempt.payment?.orderId) orderIds.push(attempt.payment.orderId);
      }
    }
    if (orderIds.length) {
      await prisma.adminNotification.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: orderIds.map((id) => "ORDER_CREATED:" + id) } } });
    }
    if (eventKeys.length) {
      await prisma.adminNotification.deleteMany({ where: { eventKey: { in: eventKeys } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: eventKeys } } });
    }
    if (paymentIds.length) await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    if (orderIds.length) await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    if (attemptIds.length) await prisma.checkoutPaymentAttempt.deleteMany({ where: { id: { in: attemptIds } } });
    for (const userId of userIds) {
      await prisma.cart.deleteMany({ where: { userId } });
      await prisma.userAddress.deleteMany({ where: { userId } });
    }
    if (productIds.length) {
      await prisma.productColorStock.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (shippingIds.length) await prisma.shippingMethod.deleteMany({ where: { id: { in: shippingIds } } });
    if (adminId) {
      await prisma.adminAuditLog.deleteMany({ where: { adminId } });
      await prisma.user.deleteMany({ where: { id: adminId } });
    }
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (originalSettings) {
      await prisma.paymentSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1, provider: originalSettings.provider, merchantId: originalSettings.merchantId,
          merchantIdCiphertext: originalSettings.merchantIdCiphertext, environment: originalSettings.environment,
          callbackUrl: originalSettings.callbackUrl, isEnabled: originalSettings.isEnabled,
        },
        update: {
          provider: originalSettings.provider, merchantId: originalSettings.merchantId,
          merchantIdCiphertext: originalSettings.merchantIdCiphertext, environment: originalSettings.environment,
          callbackUrl: originalSettings.callbackUrl, isEnabled: originalSettings.isEnabled,
        },
      });
    } else {
      await prisma.paymentSettings.deleteMany({ where: { id: 1 } });
    }
    await prisma.$disconnect();
  }
});
