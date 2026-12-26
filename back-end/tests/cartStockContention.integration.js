import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL concurrent add-to-cart never exceeds product stock or duplicates cart lines", {
  skip: !enabled,
  timeout: 45000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Cart contention tests are restricted to disposable persoona_test.");

  const [{ default: prisma }, { addCartItem }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/cart.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const stock = 8;
  const attemptsCount = 16;
  let userId;
  let productId;
  const productCode = `CI-CART-CONTENTION-${suffix}`;

  try {
    const [user, product] = await Promise.all([
      prisma.user.create({
        data: {
          username: `ci-cart-contention-${suffix}`,
          passwordHash: "ci-only-not-a-real-password",
          role: "USER",
        },
        select: { id: true },
      }),
      prisma.product.create({
        data: {
          productCode,
          title: "CI concurrent cart product",
          brand: "Persoona CI",
          count: stock,
          price: 99000n,
          images: [],
        },
        select: { id: true },
      }),
    ]);
    userId = user.id;
    productId = product.id;

    const results = await Promise.allSettled(
      Array.from({ length: attemptsCount }, () => addCartItem(userId, productCode, 1)),
    );
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");

    const [cart, currentProduct] = await Promise.all([
      prisma.cart.findUnique({
        where: { userId },
        select: { items: { select: { id: true, productId: true, quantity: true, color: true } } },
      }),
      prisma.product.findUnique({
        where: { id: productId },
        select: { count: true },
      }),
    ]);

    const cartItems = cart?.items ?? [];
    const storedQuantity = cartItems.reduce((sum, item) => sum + item.quantity, 0);

    assert.ok(fulfilled.length > 0, "At least one concurrent add-to-cart request must succeed.");
    assert.ok(rejected.length > 0, "Requests beyond available stock must be rejected.");
    assert.equal(cartItems.length, 1, "Concurrent requests must not create duplicate cart lines.");
    assert.equal(cartItems[0].productId, productId);
    assert.equal(cartItems[0].color, "");
    assert.equal(storedQuantity, fulfilled.length, "Persisted cart quantity must equal successful additions.");
    assert.ok(storedQuantity <= stock, "Cart quantity must never exceed available product stock.");
    assert.equal(currentProduct.count, stock, "Adding to cart must not reserve or mutate product inventory.");
  } finally {
    if (userId) {
      await prisma.cart.deleteMany({ where: { userId } });
      await prisma.userAddress.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    if (productId) {
      await prisma.product.deleteMany({ where: { id: productId } });
    }
    await prisma.$disconnect();
  }
});
