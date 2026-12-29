import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("PostgreSQL serializable stock reservations never oversell and roll back partial color updates", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { reserveStock }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/stock.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const productCode = `CI-STOCK-${suffix}`;
  const rollbackCode = `CI-ROLLBACK-${suffix}`;
  let productId;
  let rollbackProductId;

  const reserveWithRetry = async (id) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await prisma.$transaction(
          (tx) => reserveStock(tx, { productId: id, color: "Black", quantity: 1, title: "CI concurrency product" }),
          { isolationLevel: "Serializable" },
        );
      } catch (error) {
        if (error?.code === "P2034" && attempt < 4) continue;
        throw error;
      }
    }
    throw new Error("Serializable stock reservation retries exhausted.");
  };

  try {
    const product = await prisma.product.create({
      data: { productCode, title: "CI concurrency product", brand: "Persoona CI", count: 3, price: 100000n, images: [] },
      select: { id: true },
    });
    productId = product.id;
    await prisma.productColorStock.create({
      data: { productId, color: "Black", count: 3 },
    });

    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () => reserveWithRetry(productId)),
    );
    const successes = attempts.filter((result) => result.status === "fulfilled");
    const failures = attempts.filter((result) => result.status === "rejected");
    assert.equal(successes.length, 3, "Only the three available units may be reserved.");
    assert.equal(failures.length, 5, "Every excess reservation must fail.");

    const [remainingProduct, remainingColor] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId }, select: { count: true } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "Black" } }, select: { count: true } }),
    ]);
    assert.equal(remainingProduct.count, 0);
    assert.equal(remainingColor.count, 0);

    const rollbackProduct = await prisma.product.create({
      data: { productCode: rollbackCode, title: "CI rollback product", brand: "Persoona CI", count: 0, price: 100000n, images: [] },
      select: { id: true },
    });
    rollbackProductId = rollbackProduct.id;
    await prisma.productColorStock.create({
      data: { productId: rollbackProductId, color: "Black", count: 2 },
    });

    await assert.rejects(
      prisma.$transaction(
        (tx) => reserveStock(tx, { productId: rollbackProductId, color: "Black", quantity: 1, title: "CI rollback product" }),
        { isolationLevel: "Serializable" },
      ),
      (error) => error?.status === 409,
    );
    const unchangedColor = await prisma.productColorStock.findUnique({
      where: { productId_color: { productId: rollbackProductId, color: "Black" } },
      select: { count: true },
    });
    assert.equal(unchangedColor.count, 2, "A failed product-level reservation must roll back its earlier color decrement.");
  } finally {
    await prisma.product.deleteMany({
      where: { id: { in: [productId, rollbackProductId].filter(Number.isInteger) } },
    });
    await prisma.$disconnect();
  }
});
