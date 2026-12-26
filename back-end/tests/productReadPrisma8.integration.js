import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const normalize = (value) => {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  }
  return value;
};

test("Prisma ORM 8 reads product detail with exact BigInt prices and color stock parity", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname));
  assert.equal(databaseUrl.pathname, "/persoona_test");

  const [{ default: prisma }, { db }, pilot] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/prisma/db.ts"),
    import("../src/services/productRead.prisma8.service.js"),
  ]);

  const suffix = randomUUID();
  const productCode = `P8-${suffix}`;
  let categoryId;
  let productId;

  try {
    const category = await prisma.category.create({
      data: { name: `P8 product category ${suffix}`, slug: `p8-product-${suffix}` },
      select: { id: true },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        productCode,
        title: "Prisma 8 BigInt compatibility fixture",
        brand: "Persoona CI",
        count: 8,
        color: "Black, Blue",
        price: 9007199254740993123n,
        discountedPrice: 8999999999999999999n,
        specifications: [{ key: "fixture", value: "bigint" }],
        description: "Disposable CI fixture",
        images: ["/uploads/prisma8-fixture.jpg"],
        categoryId,
        colorStocks: {
          create: [
            { color: "Black", count: 5 },
            { color: "Blue", count: 3 },
          ],
        },
      },
      select: { id: true },
    });
    productId = product.id;

    const legacy = await prisma.product.findUnique({
      where: { productCode },
      include: {
        category: true,
        colorStocks: {
          orderBy: { id: "asc" },
          select: { id: true, color: true, count: true },
        },
      },
    });
    const modern = await pilot.getProductByCodeWithPrisma8(productCode);

    assert.ok(modern);
    assert.equal(typeof modern.price, "bigint");
    assert.equal(typeof modern.discountedPrice, "bigint");
    assert.equal(modern.price, 9007199254740993123n);
    assert.equal(modern.discountedPrice, 8999999999999999999n);
    assert.deepEqual(normalize(modern), normalize(legacy));
    assert.deepEqual(modern.colorStocks.map((stock) => [stock.color, stock.count]), [
      ["Black", 5],
      ["Blue", 3],
    ]);
    assert.equal(await pilot.getProductByCodeWithPrisma8(`missing-${suffix}`), null);
  } finally {
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (categoryId) await prisma.category.deleteMany({ where: { id: categoryId } });
    await Promise.all([db.close(), prisma.$disconnect()]);
  }
});
