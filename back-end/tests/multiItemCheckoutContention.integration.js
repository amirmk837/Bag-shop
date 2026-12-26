import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL concurrent multi-item checkouts reserve every SKU atomically without partial orders", {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Multi-item checkout contention is restricted to disposable persoona_test.");

  const [{ default: prisma }, { createCustomerOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const customerCount = 8;
  const availableUnitsPerSku = 4;
  const userIds = [];
  const productIds = [];
  let shippingMethodId;

  try {
    const firstProduct = await prisma.product.create({
      data: {
        productCode: `CI-MULTI-CHECKOUT-A-${suffix}`,
        title: "CI multi-item checkout product A",
        brand: "Persoona CI",
        count: availableUnitsPerSku,
        price: 125000n,
        images: [],
      },
      select: { id: true },
    });
    productIds.push(firstProduct.id);

    const secondProduct = await prisma.product.create({
      data: {
        productCode: `CI-MULTI-CHECKOUT-B-${suffix}`,
        title: "CI multi-item checkout product B",
        brand: "Persoona CI",
        count: availableUnitsPerSku,
        price: 175000n,
        images: [],
      },
      select: { id: true },
    });
    productIds.push(secondProduct.id);
    const products = [firstProduct, secondProduct];

    const shippingMethod = await prisma.shippingMethod.create({
      data: { name: `CI multi-item shipping ${suffix}`, price: 25000, isActive: true },
      select: { id: true },
    });
    shippingMethodId = shippingMethod.id;

    await prisma.productColorStock.createMany({
      data: products.map(({ id }, index) => ({
        productId: id,
        color: index === 0 ? "Black" : "Navy",
        count: availableUnitsPerSku,
      })),
    });

    for (let index = 0; index < customerCount; index += 1) {
      const user = await prisma.user.create({
        data: {
          username: `ci-multi-contention-${suffix}-${index}`,
          passwordHash: "ci-only-not-a-real-password",
          role: "USER",
          address: {
            create: {
              recipientName: `CI Multi Customer ${index}`,
              recipientPhone: "09120000000",
              province: "تهران",
              city: "تهران",
              addressLine: `CI disposable multi-item address ${index}`,
              postalCode: "1111111111",
              plateNumber: "1",
              unitNumber: "2",
            },
          },
          cart: {
            create: {
              items: {
                create: [
                  { productId: products[0].id, quantity: 1, color: "Black" },
                  { productId: products[1].id, quantity: 1, color: "Navy" },
                ],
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

    assert.equal(successes.length, availableUnitsPerSku, "A checkout must reserve both SKUs, so only four complete orders can succeed.");
    assert.equal(failures.length, customerCount - availableUnitsPerSku, "Every checkout after either SKU is exhausted must fail.");

    const [remainingProducts, remainingColors, createdOrders, remainingCartItems] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, count: true },
      }),
      prisma.productColorStock.findMany({
        where: { productId: { in: productIds } },
        select: { productId: true, color: true, count: true },
      }),
      prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: {
          id: true,
          userId: true,
          status: true,
          items: { select: { productId: true, quantity: true, color: true } },
        },
      }),
      prisma.cartItem.findMany({
        where: { cart: { userId: { in: userIds } } },
        select: { cart: { select: { userId: true } }, productId: true, quantity: true, color: true },
      }),
    ]);

    assert.equal(remainingProducts.length, 2);
    assert.ok(remainingProducts.every((product) => product.count === 0), "Neither product may be oversold or left partially reserved.");
    assert.equal(remainingColors.length, 2);
    assert.ok(remainingColors.every((stock) => stock.count === 0), "Both color inventories must be fully and consistently reserved.");

    assert.equal(createdOrders.length, availableUnitsPerSku, "Failed multi-item checkouts must not leave partial orders.");
    assert.ok(createdOrders.every((order) => order.status === "PENDING"));
    assert.ok(createdOrders.every((order) => (
      order.items.length === 2
      && order.items.every((item) => item.quantity === 1)
      && order.items.some((item) => item.productId === products[0].id && item.color === "Black")
      && order.items.some((item) => item.productId === products[1].id && item.color === "Navy")
    )), "Every committed order must contain both complete SKU/color lines.");

    const successfulUserIds = new Set(createdOrders.map((order) => order.userId));
    const failedUserIds = new Set(userIds.filter((userId) => !successfulUserIds.has(userId)));
    assert.equal(remainingCartItems.length, failedUserIds.size * 2, "Failed carts must retain both items; successful carts must be cleared.");
    assert.ok(remainingCartItems.every((item) => failedUserIds.has(item.cart.userId)));
    for (const failedUserId of failedUserIds) {
      const failedCartItems = remainingCartItems.filter((item) => item.cart.userId === failedUserId);
      assert.equal(failedCartItems.length, 2, "A failed multi-item checkout must retain the complete original cart.");
      assert.ok(failedCartItems.some((item) => item.productId === products[0].id && item.color === "Black"));
      assert.ok(failedCartItems.some((item) => item.productId === products[1].id && item.color === "Navy"));
    }
  } finally {
    if (userIds.length) {
      const orders = await prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: { id: true },
      });
      const orderIds = orders.map(({ id }) => id);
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
    if (productIds.length) {
      await prisma.productColorStock.deleteMany({ where: { productId: { in: productIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    }
    if (shippingMethodId) {
      await prisma.shippingMethod.deleteMany({ where: { id: shippingMethodId } });
    }
    await prisma.$disconnect();
  }
});
