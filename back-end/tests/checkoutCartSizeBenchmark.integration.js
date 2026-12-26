import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("checkout cart-size probe preserves complete orders at 1, 5, 10 and 25 lines", {
  skip: !enabled,
  timeout: 90000,
}, async (t) => {
  assert.equal(process.env.NODE_ENV, "test", "Integration benchmarks require NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to benchmark a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Cart-size probe is restricted to disposable persoona_test.");

  const [{ default: prisma }, { createCustomerOrder }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/order.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const cartSizes = [1, 5, 10, 25];
  const productIds = [];
  const userIds = [];
  const orderIds = [];
  let shippingMethodId;

  try {
    const shipping = await prisma.shippingMethod.create({
      data: { name: `CI cart-size shipping ${suffix}`, price: 25000, isActive: true },
      select: { id: true },
    });
    shippingMethodId = shipping.id;

    const measurements = [];
    for (const size of cartSizes) {
      const prefix = `CI-CART-SIZE-${suffix}-${size}-`;
      const products = await prisma.product.createMany({
        data: Array.from({ length: size }, (_, index) => ({
          productCode: `${prefix}${index}`,
          title: `CI cart-size ${size} item ${index}`,
          brand: "Persoona CI",
          count: 1,
          price: BigInt(100000 + index),
          images: [],
        })),
      });
      assert.equal(products.count, size);
      const fixtures = await prisma.product.findMany({
        where: { productCode: { startsWith: prefix } },
        select: { id: true, productCode: true },
        orderBy: { productCode: "asc" },
      });
      assert.equal(fixtures.length, size);
      productIds.push(...fixtures.map(({ id }) => id));

      await prisma.productColorStock.createMany({
        data: fixtures.map(({ id }, index) => ({
          productId: id,
          color: `CI-Color-${index}`,
          count: 1,
        })),
      });

      const user = await prisma.user.create({
        data: {
          username: `ci-cart-size-${suffix}-${size}`,
          passwordHash: "ci-only-not-a-real-password",
          role: "USER",
          address: {
            create: {
              recipientName: `CI Cart Size ${size}`,
              recipientPhone: "09120000000",
              province: "تهران",
              city: "تهران",
              addressLine: `CI disposable cart-size address ${size}`,
              postalCode: "1111111111",
              plateNumber: "1",
              unitNumber: "2",
            },
          },
          cart: {
            create: {
              items: {
                create: fixtures.map(({ id }, index) => ({
                  productId: id,
                  quantity: 1,
                  color: `CI-Color-${index}`,
                })),
              },
            },
          },
        },
        select: { id: true },
      });
      userIds.push(user.id);

      const startedAt = performance.now();
      const order = await createCustomerOrder(user.id, shippingMethodId);
      const elapsedMs = performance.now() - startedAt;
      orderIds.push(order.id);

      assert.equal(order.items.length, size, `Order with ${size} cart lines must be complete.`);
      assert.equal(order.items.reduce((sum, item) => sum + item.quantity, 0), size);
      const remainingStock = await prisma.product.findMany({
        where: { id: { in: fixtures.map(({ id }) => id) } },
        select: { count: true },
      });
      assert.ok(remainingStock.every(({ count }) => count === 0), `All ${size} units must be reserved exactly once.`);

      measurements.push({ cartLines: size, elapsedMs: Number(elapsedMs.toFixed(2)), orderLines: order.items.length });
      await t.test(`creates a complete atomic order for ${size} cart lines`, () => {
        assert.equal(order.items.length, size);
      });
    }

    console.log("CHECKOUT_CART_SIZE_BENCHMARK", JSON.stringify({
      environment: "disposable-postgresql-ci",
      measurements,
      note: "Diagnostic latency samples only; no hard performance threshold is asserted because shared CI timing is noisy.",
    }));
  } finally {
    if (orderIds.length) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.adminNotification.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    if (userIds.length) {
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
