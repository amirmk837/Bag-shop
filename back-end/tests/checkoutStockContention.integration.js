import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL concurrent customer checkouts never oversell and preserve failed carts", {
  skip: !enabled,
  timeout: 45000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { createCustomerOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const customerCount = 8;
  const availableUnits = 4;
  const userIds = [];
  let productId;
  let shippingMethodId;

  try {
    const [product, shippingMethod] = await Promise.all([
      prisma.product.create({
        data: {
          productCode: `CI-CHECKOUT-CONTENTION-${suffix}`,
          title: "CI checkout contention product",
          brand: "Persoona CI",
          count: availableUnits,
          price: 125000n,
          images: [],
        },
        select: { id: true },
      }),
      prisma.shippingMethod.create({
        data: { name: `CI contention shipping ${suffix}`, price: 25000, isActive: true },
        select: { id: true },
      }),
    ]);
    productId = product.id;
    shippingMethodId = shippingMethod.id;

    await prisma.productColorStock.create({
      data: { productId, color: "Black", count: availableUnits },
    });

    for (let index = 0; index < customerCount; index += 1) {
      const user = await prisma.user.create({
        data: {
          username: `ci-contention-${suffix}-${index}`,
          passwordHash: "ci-only-not-a-real-password",
          role: "USER",
          address: {
            create: {
              recipientName: `CI Customer ${index}`,
              recipientPhone: "09120000000",
              province: "تهران",
              city: "تهران",
              addressLine: `CI disposable contention address ${index}`,
              postalCode: "1111111111",
              plateNumber: "1",
              unitNumber: "2",
            },
          },
          cart: {
            create: {
              items: {
                create: [{ productId, quantity: 1, color: "Black" }],
              },
            },
          },
        },
        select: { id: true },
      });
      userIds.push(user.id);
    }

    const attempts = await Promise.allSettled(
      userIds.map((userId) => createCustomerOrder(userId, shippingMethodId)),
    );
    const successes = attempts.filter((result) => result.status === "fulfilled");
    const failures = attempts.filter((result) => result.status === "rejected");

    assert.equal(successes.length, availableUnits, "Only the available four units may be checked out.");
    assert.equal(failures.length, customerCount - availableUnits, "Every checkout beyond available stock must be rejected.");

    const [remainingProduct, remainingColor, createdOrders, remainingCartItems] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "Black" } },
        select: { count: true },
      }),
      prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, status: true, items: { select: { quantity: true, color: true } } },
      }),
      prisma.cartItem.findMany({
        where: { cart: { userId: { in: userIds } } },
        select: { cart: { select: { userId: true } }, quantity: true, color: true },
      }),
    ]);

    assert.equal(remainingProduct.count, 0, "Product stock must never become negative or remain incorrectly reserved.");
    assert.equal(remainingColor.count, 0, "Color stock must never become negative or remain incorrectly reserved.");
    assert.equal(createdOrders.length, availableUnits, "Only successful checkouts may create orders.");
    assert.ok(createdOrders.every((order) => order.status === "PENDING"));
    assert.ok(createdOrders.every((order) => order.items.length === 1 && order.items[0].quantity === 1 && order.items[0].color === "Black"));

    const successfulUserIds = new Set(createdOrders.map((order) => order.userId));
    const failedUserIds = new Set(userIds.filter((userId) => !successfulUserIds.has(userId)));
    assert.equal(remainingCartItems.length, failedUserIds.size, "Failed checkout carts must remain available for retry.");
    assert.ok(remainingCartItems.every((item) => failedUserIds.has(item.cart.userId)), "Only failed customers may retain their cart item.");
  } finally {
    if (userIds.length) {
      const orders = await prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: { id: true },
      });
      const orderIds = orders.map((order) => order.id);
      if (orderIds.length) {
        await prisma.adminAuditLog.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.adminNotification.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
      }
      await prisma.cart.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userAddress.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (shippingMethodId) await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    await prisma.$disconnect();
  }
});
