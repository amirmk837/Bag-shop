import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("checkout rolls back earlier stock reservations when a later cart line is unavailable", {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests require NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Rollback test is restricted to disposable persoona_test.");

  const [{ default: prisma }, { createCustomerOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const prefix = `CI-ROLLBACK-${suffix}-`;
  const userIds = [];
  const productIds = [];
  let shippingMethodId;

  try {
    const shipping = await prisma.shippingMethod.create({
      data: { name: `CI rollback shipping ${suffix}`, price: 25000, isActive: true },
      select: { id: true },
    });
    shippingMethodId = shipping.id;

    const created = await prisma.product.createMany({
      data: [0, 1].map((index) => ({
        productCode: `${prefix}${index}`,
        title: `CI rollback line ${index}`,
        brand: "Persoona CI",
        count: index === 0 ? 1 : 0,
        price: BigInt(100000 + index),
        images: [],
      })),
    });
    assert.equal(created.count, 2);

    const products = await prisma.product.findMany({
      where: { productCode: { startsWith: prefix } },
      select: { id: true, productCode: true },
      orderBy: { productCode: "asc" },
    });
    assert.equal(products.length, 2);
    productIds.push(...products.map(({ id }) => id));

    await prisma.productColorStock.createMany({
      data: products.map(({ id }, index) => ({
        productId: id,
        color: `CI-Rollback-Color-${index}`,
        count: index === 0 ? 1 : 0,
      })),
    });

    const user = await prisma.user.create({
      data: {
        username: `ci-checkout-rollback-${suffix}`,
        passwordHash: "ci-only-not-a-real-password",
        role: "USER",
        address: {
          create: {
            recipientName: "CI Rollback",
            recipientPhone: "09120000000",
            province: "تهران",
            city: "تهران",
            addressLine: "CI disposable rollback address",
            postalCode: "1111111111",
            plateNumber: "1",
            unitNumber: "2",
          },
        },
        cart: {
          create: {
            items: {
              create: products.map(({ id }, index) => ({
                productId: id,
                quantity: 1,
                color: `CI-Rollback-Color-${index}`,
              })),
            },
          },
        },
      },
      select: { id: true },
    });
    userIds.push(user.id);

    await assert.rejects(
      createCustomerOrder(user.id, shippingMethodId),
      (error) => Boolean(error && (error.status === 400 || error.status === 409)),
    );

    const stock = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { productCode: true, count: true },
      orderBy: { productCode: "asc" },
    });
    assert.deepEqual(stock.map(({ count }) => count), [1, 0],
      "The first SKU reservation must roll back when the second SKU is unavailable.");

    const colorStock = await prisma.productColorStock.findMany({
      where: { productId: { in: productIds } },
      select: { count: true },
      orderBy: { productId: "asc" },
    });
    assert.deepEqual(colorStock.map(({ count }) => count), [1, 0],
      "Color-level reservation must also roll back atomically.");

    assert.equal(await prisma.order.count({ where: { userId: user.id } }), 0,
      "A failed multi-line checkout must not leave an order.");
    assert.equal(await prisma.cartItem.count({ where: { cart: { userId: user.id } } }), 2,
      "The customer cart must remain unchanged after rollback.");

    console.log("CHECKOUT_ATOMIC_ROLLBACK", JSON.stringify({
      cartLines: 2,
      expectedStockAfterFailure: [1, 0],
      orderCreated: false,
      cartPreserved: true,
    }));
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
