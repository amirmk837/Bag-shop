import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("checkout contention matrix preserves inventory invariants across cart sizes and concurrency levels", {
  skip: !enabled,
  timeout: 360000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests require NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Matrix is restricted to disposable persoona_test.");

  const [{ default: prisma }, { createCustomerOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const cartSizes = [5, 10, 25];
  const concurrencyLevels = [4, 8, 16, 32];
  const productIds = [];
  const userIds = [];
  const orderIds = [];
  let shippingMethodId;

  try {
    const shipping = await prisma.shippingMethod.create({
      data: { name: `CI contention matrix shipping ${suffix}`, price: 25000, isActive: true },
      select: { id: true },
    });
    shippingMethodId = shipping.id;

    const measurements = [];
    for (const cartSize of cartSizes) {
      for (const concurrentCustomers of concurrencyLevels) {
        const availableOrders = Math.floor(concurrentCustomers / 2);
        const prefix = `CI-CART-MATRIX-${suffix}-${cartSize}-${concurrentCustomers}-`;
        const created = await prisma.product.createMany({
          data: Array.from({ length: cartSize }, (_, index) => ({
            productCode: `${prefix}${index}`,
            title: `CI contention ${cartSize} line ${index}`,
            brand: "Persoona CI",
            count: availableOrders,
            price: BigInt(100000 + index),
            images: [],
          })),
        });
        assert.equal(created.count, cartSize);

        const products = await prisma.product.findMany({
          where: { productCode: { startsWith: prefix } },
          select: { id: true, productCode: true },
          orderBy: { productCode: "asc" },
        });
        assert.equal(products.length, cartSize);
        productIds.push(...products.map(({ id }) => id));

        await prisma.productColorStock.createMany({
          data: products.map(({ id }, index) => ({
            productId: id,
            color: `CI-Matrix-Color-${index}`,
            count: availableOrders,
          })),
        });

        const scenarioUsers = [];
        for (let customerIndex = 0; customerIndex < concurrentCustomers; customerIndex += 1) {
          const user = await prisma.user.create({
            data: {
              username: `ci-cart-matrix-${suffix}-${cartSize}-${concurrentCustomers}-${customerIndex}`,
              passwordHash: "ci-only-not-a-real-password",
              role: "USER",
              address: {
                create: {
                  recipientName: `CI Matrix ${cartSize}-${concurrentCustomers}-${customerIndex}`,
                  recipientPhone: "09120000000",
                  province: "تهران",
                  city: "تهران",
                  addressLine: `CI disposable matrix address ${cartSize}-${concurrentCustomers}-${customerIndex}`,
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
                      color: `CI-Matrix-Color-${index}`,
                    })),
                  },
                },
              },
            },
            select: { id: true },
          });
          userIds.push(user.id);
          scenarioUsers.push(user.id);
        }

        const startedAt = performance.now();
        const attempts = await Promise.allSettled(
          scenarioUsers.map((userId) => createCustomerOrder(userId, shippingMethodId)),
        );
        const elapsedMs = performance.now() - startedAt;
        const successes = attempts.filter((result) => result.status === "fulfilled");
        const failures = attempts.filter((result) => result.status === "rejected");
        const successfulUserIds = scenarioUsers.filter((_, index) => attempts[index].status === "fulfilled");

        assert.equal(successes.length, availableOrders,
          `Exactly ${availableOrders} of ${concurrentCustomers} carts of size ${cartSize} may reserve stock.`);
        assert.equal(failures.length, concurrentCustomers - availableOrders);

        const successfulOrders = successes.map((result) => result.value);
        orderIds.push(...successfulOrders.map(({ id }) => id));
        assert.ok(successfulOrders.every((order) => order.items.length === cartSize),
          "Every successful order must contain all cart lines.");

        const productStock = await prisma.product.findMany({
          where: { id: { in: products.map(({ id }) => id) } },
          select: { count: true },
        });
        const colorStock = await prisma.productColorStock.findMany({
          where: { productId: { in: products.map(({ id }) => id) } },
          select: { count: true },
        });
        assert.ok(productStock.every(({ count }) => count === 0), "All product stock must be consumed exactly once per successful order.");
        assert.ok(colorStock.every(({ count }) => count === 0), "All color stock must be consumed exactly once per successful order.");

        const failedUserIds = scenarioUsers.filter((userId) => !successfulUserIds.includes(userId));
        const retainedCartItems = await prisma.cartItem.findMany({
          where: { cart: { userId: { in: failedUserIds } } },
          select: { id: true },
        });
        assert.equal(retainedCartItems.length, failedUserIds.length * cartSize,
          "Failed carts must retain every original line.");

        measurements.push({
          cartLines: cartSize,
          concurrentCustomers,
          availableOrders,
          successfulOrders: successes.length,
          rejectedOrders: failures.length,
          elapsedMs: Number(elapsedMs.toFixed(2)),
          successfulOrderLines: successfulOrders.reduce((sum, order) => sum + order.items.length, 0),
        });
      }
    }

    console.log("CHECKOUT_CART_CONTENTION_MATRIX", JSON.stringify({
      environment: "disposable-postgresql-ci",
      scenarios: measurements.length,
      concurrencyLevels,
      measurements,
      guarantees: ["no oversell", "no partial order", "failed carts preserved"],
      note: "Latency is diagnostic; shared CI timing is not a production SLO.",
    }));
  } finally {
    if (userIds.length) {
      const foundOrders = await prisma.order.findMany({
        where: { userId: { in: userIds } },
        select: { id: true },
      });
      const allOrderIds = [...new Set([...orderIds, ...foundOrders.map(({ id }) => id)])];
      if (allOrderIds.length) {
        await prisma.adminAuditLog.deleteMany({ where: { orderId: { in: allOrderIds } } });
        await prisma.adminNotification.deleteMany({ where: { orderId: { in: allOrderIds } } });
        await prisma.payment.deleteMany({ where: { orderId: { in: allOrderIds } } });
        await prisma.order.deleteMany({ where: { id: { in: allOrderIds } } });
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
