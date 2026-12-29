import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";
// paymentSettings.crypto reads the frozen env config on first import; seed its test-only key before any service imports.
if (enabled) process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");

test("PostgreSQL checkout idempotency creates one bank-transfer order under concurrent retries", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { startBankTransferOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/bankTransfer.service.js"),
  ]);

  const suffix = crypto.randomUUID();
  const username = `ci-idempotency-${suffix}`;
  const productCode = `CI-IDEMPOTENCY-${suffix}`;
  const shippingName = `CI Idempotency Shipping ${suffix}`;
  const secondShippingName = `CI Idempotency Shipping Alt ${suffix}`;
  const cardNumber = "6037990000000000";
  const idempotencyKey = crypto.randomUUID();
  let userId, productId, shippingMethodId, secondShippingMethodId, accountId, orderId;

  try {
    const user = await prisma.user.create({
      data: { username, passwordHash: "ci-only-not-a-real-password", role: "USER" },
      select: { id: true },
    });
    userId = user.id;

    const [product, shipping, secondShipping, account] = await Promise.all([
      prisma.product.create({
        data: { productCode, title: "Idempotency integration product", brand: "CI", count: 5, price: 100000n, images: [] },
        select: { id: true },
      }),
      prisma.shippingMethod.create({ data: { name: shippingName, price: 25000, isActive: true }, select: { id: true } }),
      prisma.shippingMethod.create({ data: { name: secondShippingName, price: 35000, isActive: true }, select: { id: true } }),
      prisma.bankTransferAccount.create({
        data: { bankName: "CI Bank", accountHolder: "CI Account", cardNumber, isActive: true, sortOrder: 1 },
        select: { id: true },
      }),
    ]);
    productId = product.id;
    shippingMethodId = shipping.id;
    secondShippingMethodId = secondShipping.id;
    accountId = account.id;

    await Promise.all([
      prisma.userAddress.create({
        data: {
          userId, recipientName: "CI Customer", recipientPhone: "09120000000",
          province: "تهران", city: "تهران", addressLine: "Disposable integration address",
          postalCode: "1111111111",
        },
      }),
      prisma.productColorStock.create({ data: { productId, color: "Black", count: 5 } }),
    ]);
    const cart = await prisma.cart.create({
      data: { userId, items: { create: [{ productId, quantity: 2, color: "Black" }] } },
      select: { id: true },
    });

    const attempts = await Promise.all([
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
    ]);
    assert.equal(attempts[0].orderId, attempts[1].orderId);
    assert.equal(attempts[0].paymentId, attempts[1].paymentId);
    orderId = attempts[0].orderId;

    const [orders, payments, stock, cartItems] = await Promise.all([
      prisma.order.count({ where: { userId } }),
      prisma.payment.count({ where: { idempotencyKey } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
      prisma.cartItem.count({ where: { cartId: cart.id } }),
    ]);
    assert.equal(orders, 1, "Concurrent retries must create one order.");
    assert.equal(payments, 1, "Concurrent retries must create one payment.");
    assert.equal(await prisma.adminNotificationOutbox.count({ where: { eventKey: `ORDER_CREATED:${orderId}` } }), 1, "Concurrent retries must enqueue one order event.");
    assert.equal(stock.count, 3, "Inventory must be reserved exactly once.");
    assert.equal(cartItems, 0, "The successful checkout must clear the cart exactly once.");

    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId + 100000, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key with a different destination bank account must conflict before account lookup.",
    );

    await assert.rejects(
      startBankTransferOrder(userId, secondShippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key with a different shipping method must conflict.",
    );

    await prisma.shippingMethod.update({ where: { id: shippingMethodId }, data: { price: 26000 } });
    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key after the selected shipping price changes must conflict.",
    );
    await prisma.shippingMethod.update({ where: { id: shippingMethodId }, data: { price: 25000 } });

    await prisma.userAddress.update({
      where: { userId },
      data: { addressLine: "Changed after checkout" },
    });
    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key after changing the delivery address must conflict.",
    );

    await prisma.userAddress.update({
      where: { userId },
      data: { addressLine: "Disposable integration address" },
    });
    await prisma.cartItem.create({
      data: { cartId: cart.id, productId, quantity: 1, color: "Black" },
    });
    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key with a changed quantity must conflict.",
    );

    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await prisma.cartItem.create({
      data: { cartId: cart.id, productId, quantity: 2, color: "Blue" },
    });
    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key with a changed product variant must conflict.",
    );

    await prisma.product.update({
      where: { id: productId },
      data: { price: 120000n },
    });
    await prisma.cartItem.updateMany({
      where: { cartId: cart.id },
      data: { color: "Black", quantity: 2 },
    });
    await assert.rejects(
      startBankTransferOrder(userId, shippingMethodId, accountId, idempotencyKey),
      (error) => error?.status === 409,
      "Reusing a key after the server-side product price changes must conflict.",
    );
    assert.equal(await prisma.order.count({ where: { userId } }), 1);
    assert.equal(await prisma.payment.count({ where: { idempotencyKey } }), 1);
  } finally {
    if (orderId) {
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: `ORDER_CREATED:${orderId}` } });
      await prisma.payment.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    if (userId) {
      await prisma.cart.deleteMany({ where: { userId } });
      await prisma.userAddress.deleteMany({ where: { userId } });
    }
    if (accountId) await prisma.bankTransferAccount.deleteMany({ where: { id: accountId } });
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (shippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    if (secondShippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: secondShippingMethodId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});


test("PostgreSQL Zarinpal checkout idempotently reuses one payment attempt without creating an order before Verify", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Restricted to disposable persoona_test.");

  process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");
  const [{ default: prisma }, { startCustomerPayment }, { encryptPaymentSecret }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/payment.service.js"),
    import("../src/utils/paymentSettings.crypto.js"),
  ]);

  const suffix = crypto.randomUUID();
  const username = `ci-zarinpal-idempotency-${suffix}`;
  const productCode = `CI-ZARINPAL-${suffix}`;
  const shippingName = `CI Zarinpal Shipping ${suffix}`;
  const idempotencyKey = crypto.randomUUID();
  const merchantId = "12345678-1234-1234-1234-123456789abc";
  const originalSettings = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
  const originalFetch = globalThis.fetch;
  let userId, productId, shippingMethodId, cartId, attemptId;
  let gatewayRequestCount = 0;

  try {
    const user = await prisma.user.create({
      data: { username, passwordHash: "ci-only-not-a-real-password", role: "USER" },
      select: { id: true },
    });
    userId = user.id;

    const [product, shipping] = await Promise.all([
      prisma.product.create({
        data: { productCode, title: "Zarinpal idempotency integration product", brand: "CI", count: 5, price: 100000n, images: [] },
        select: { id: true },
      }),
      prisma.shippingMethod.create({
        data: { name: shippingName, price: 25000, isActive: true },
        select: { id: true },
      }),
    ]);
    productId = product.id;
    shippingMethodId = shipping.id;

    await Promise.all([
      prisma.userAddress.create({
        data: {
          userId, recipientName: "CI Customer", recipientPhone: "09120000000",
          province: "تهران", city: "تهران", addressLine: "Disposable Zarinpal address",
          postalCode: "1111111111",
        },
      }),
      prisma.productColorStock.create({ data: { productId, color: "Black", count: 5 } }),
    ]);
    const cart = await prisma.cart.create({
      data: { userId, items: { create: [{ productId, quantity: 2, color: "Black" }] } },
      select: { id: true },
    });
    cartId = cart.id;

    await prisma.paymentSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1, provider: "ZARINPAL", merchantId: null,
        merchantIdCiphertext: encryptPaymentSecret(merchantId),
        environment: "SANDBOX", callbackUrl: "http://localhost/api/payments/callback",
        isEnabled: true,
      },
      update: {
        provider: "ZARINPAL", merchantId: null,
        merchantIdCiphertext: encryptPaymentSecret(merchantId),
        environment: "SANDBOX", callbackUrl: "http://localhost/api/payments/callback",
        isEnabled: true,
      },
    });

    globalThis.fetch = async (url, options) => {
      gatewayRequestCount += 1;
      assert.match(String(url), /^https:\/\/sandbox\.zarinpal\.com\/pg\/v4\/payment\/request\.json$/);
      const payload = JSON.parse(options.body);
      assert.equal(payload.merchant_id, merchantId);
      assert.equal(payload.amount, 2250000);
      return {
        ok: true,
        json: async () => ({ data: { code: 100, authority: "CI-ZARINPAL-AUTHORITY-ONCE" } }),
      };
    };

    const first = await startCustomerPayment(userId, shippingMethodId, idempotencyKey);
    attemptId = first.checkoutAttemptId;
    assert.equal(first.status, "REQUESTED");
    assert.equal(first.orderId, null);
    assert.equal(first.paymentUrl, "https://sandbox.zarinpal.com/pg/StartPay/CI-ZARINPAL-AUTHORITY-ONCE");

    const attempt = await prisma.checkoutPaymentAttempt.findUnique({
      where: { idempotencyKey },
      select: { id: true, status: true, authority: true },
    });
    assert.ok(attempt);
    assert.equal(attempt.id, attemptId);
    assert.equal(attempt.status, "REQUESTED");
    assert.equal(attempt.authority, "CI-ZARINPAL-AUTHORITY-ONCE");

    const replay = await startCustomerPayment(userId, shippingMethodId, idempotencyKey);
    assert.equal(replay.checkoutAttemptId, attemptId);
    assert.equal(replay.orderId, null);
    assert.equal(replay.paymentUrl, first.paymentUrl);
    assert.equal(gatewayRequestCount, 1, "An idempotent retry must reuse the saved authority without another gateway request.");

    await assert.rejects(
      startCustomerPayment(userId, shippingMethodId, crypto.randomUUID()),
      (error) => error?.status === 409,
      "A second logical checkout must be blocked while a requested payment is unresolved.",
    );

    const [orders, payments, attempts, stock, cartItems, requestingEvent, requestedEvent] = await Promise.all([
      prisma.order.count({ where: { userId } }),
      prisma.payment.count({ where: { checkoutAttemptId: attemptId } }),
      prisma.checkoutPaymentAttempt.count({ where: { userId, idempotencyKey } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
      prisma.cartItem.count({ where: { cartId } }),
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: `CHECKOUT_PAYMENT_REQUESTING:${attemptId}` } }),
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: `CHECKOUT_PAYMENT_REQUESTED:${attemptId}` } }),
    ]);
    assert.equal(orders, 0, "Starting payment must not create an order before Verify.");
    assert.equal(payments, 0, "A final Payment row must not exist before Verify.");
    assert.equal(attempts, 1, "Idempotent retries must retain exactly one attempt.");
    assert.equal(stock.count, 5, "Inventory must not be reserved before Verify.");
    assert.equal(cartItems, 1, "The cart must remain unchanged before Verify.");
    assert.ok(requestingEvent, "The checkout-requesting transition must be enqueued.");
    assert.ok(requestedEvent, "The checkout-requested transition must be enqueued.");
  } finally {
    globalThis.fetch = originalFetch;
    if (attemptId) {
      await prisma.adminNotification.deleteMany({
        where: { eventKey: { in: [
          `CHECKOUT_PAYMENT_REQUESTING:${attemptId}`,
          `CHECKOUT_PAYMENT_REQUESTED:${attemptId}`,
        ] } },
      });
      await prisma.adminNotificationOutbox.deleteMany({
        where: { eventKey: { in: [
          `CHECKOUT_PAYMENT_REQUESTING:${attemptId}`,
          `CHECKOUT_PAYMENT_REQUESTED:${attemptId}`,
        ] } },
      });
      await prisma.checkoutPaymentAttempt.deleteMany({ where: { id: attemptId } });
    }
    if (userId) {
      await prisma.cart.deleteMany({ where: { userId } });
      await prisma.userAddress.deleteMany({ where: { userId } });
    }
    if (productId) {
      await prisma.productColorStock.deleteMany({ where: { productId } });
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    if (shippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    if (originalSettings) {
      await prisma.paymentSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1, provider: originalSettings.provider, merchantId: originalSettings.merchantId,
          merchantIdCiphertext: originalSettings.merchantIdCiphertext,
          environment: originalSettings.environment, callbackUrl: originalSettings.callbackUrl,
          isEnabled: originalSettings.isEnabled,
        },
        update: {
          provider: originalSettings.provider, merchantId: originalSettings.merchantId,
          merchantIdCiphertext: originalSettings.merchantIdCiphertext,
          environment: originalSettings.environment, callbackUrl: originalSettings.callbackUrl,
          isEnabled: originalSettings.isEnabled,
        },
      });
    } else {
      await prisma.paymentSettings.deleteMany({ where: { id: 1 } });
    }
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
