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

test("Prisma ORM 8 product list preserves Prisma 7 search, category, discount and pagination behavior", {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname));
  assert.equal(databaseUrl.pathname, "/persoona_test");

  const [{ default: prisma }, { db }, legacy, pilot, categoryRelation] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/prisma/db.ts"),
    import("../src/services/product.service.js"),
    import("../src/services/productList.prisma8.service.js"),
    import("../src/services/productCategoryRelation.experiment.service.js"),
  ]);

  const suffix = randomUUID();
  const created = { categoryIds: [], productIds: [] };
  const parentSlug = `p8-list-parent-${suffix}`;

  try {
    const parent = await prisma.category.create({
      data: { name: `P8 list parent ${suffix}`, slug: parentSlug, sortOrder: 1 },
      select: { id: true },
    });
    created.categoryIds.push(parent.id);

    const child = await prisma.category.create({
      data: { name: `P8 list child ${suffix}`, slug: `p8-list-child-${suffix}`, parentId: parent.id, sortOrder: 1 },
      select: { id: true },
    });
    created.categoryIds.push(child.id);

    const outside = await prisma.category.create({
      data: { name: `P8 list outside ${suffix}`, slug: `p8-list-outside-${suffix}` },
      select: { id: true },
    });
    created.categoryIds.push(outside.id);

    const fixtures = [
      { productCode: `P8A-${suffix}`, title: `Needle Pack A ${suffix}`, brand: "Acme Needle", price: 1000n, discountedPrice: 800n, categoryId: child.id },
      { productCode: `P8B-${suffix}`, title: `Trail Bag B ${suffix}`, brand: `Needle Brand ${suffix}`, price: 2000n, discountedPrice: 1200n, categoryId: child.id },
      { productCode: `P8C-${suffix}`, title: `Needle Parent Product ${suffix}`, brand: "Acme Parent", price: 3000n, discountedPrice: null, categoryId: parent.id },
      { productCode: `P8D-${suffix}`, title: `Needle Outside Product ${suffix}`, brand: "Outside", price: 4000n, discountedPrice: 1000n, categoryId: outside.id },
    ];

    for (const fixture of fixtures) {
      const row = await prisma.product.create({
        data: {
          ...fixture,
          count: 4,
          color: "Black",
          specifications: [],
          description: "Disposable product-list fixture",
          images: ["/uploads/prisma8-list-fixture.jpg"],
          colorStocks: { create: [{ color: "Black", count: 4 }] },
        },
        select: { id: true },
      });
      created.productIds.push(row.id);
    }

    const scenarios = [
      ["legacy unpaginated all-field search", { search: suffix.slice(0, 8), searchField: "all" }],
      ["category includes direct children", { categorySlug: parentSlug }],
      ["category relation paginated first page", { categorySlug: parentSlug, page: 1, limit: 1 }],
      ["category relation paginated second page", { categorySlug: parentSlug, page: 2, limit: 1 }],
      ["title-only search", { categorySlug: parentSlug, search: "Needle", searchField: "title" }],
      ["title-only search paginated", { categorySlug: parentSlug, search: "Needle", searchField: "title", page: 1, limit: 1 }],
      ["brand-only search", { categorySlug: parentSlug, search: "Needle Brand", searchField: "brand" }],
      ["brand-only search paginated", { categorySlug: parentSlug, search: "Needle Brand", searchField: "brand", page: 1, limit: 1 }],
      ["unknown category relation returns empty page", { categorySlug: `missing-${suffix}`, page: 1, limit: 2 }],
      ["discount filter and first page sorted by BigInt discounted price", { categorySlug: parentSlug, discountedOnly: true, sortBy: "discountedPrice", sortOrder: "desc", page: 1, limit: 1 }],
      ["discount filter and second page", { categorySlug: parentSlug, discountedOnly: true, sortBy: "discountedPrice", sortOrder: "desc", page: 2, limit: 1 }],
      ["discount percentage descending through typed SQL builder", { categorySlug: parentSlug, discountedOnly: true, sortBy: "discountPercent", sortOrder: "desc", page: 1, limit: 12 }],
      ["discount percentage ascending through typed SQL builder", { categorySlug: parentSlug, discountedOnly: true, sortBy: "discountPercent", sortOrder: "asc", page: 1, limit: 12 }],
      ["discount percentage search and pagination", { categorySlug: parentSlug, discountedOnly: true, search: "Needle", searchField: "title", sortBy: "discountPercent", sortOrder: "desc", page: 1, limit: 1 }],
      ["empty result pagination", { categorySlug: parentSlug, search: "no-such-product", page: 1, limit: 2 }],
    ];

    for (const [label, filters] of scenarios) {
      if (label.startsWith("category includes direct children") || label.startsWith("category relation paginated") || label.startsWith("title-only search") || label.startsWith("brand-only search") || label.startsWith("unknown category relation")) {
        const [expectedRelation, actualRelation] = await Promise.all([
          legacy.getProducts(filters),
          categoryRelation.getProductsWithCategoryRelation(filters),
        ]);
        assert.deepEqual(normalize(actualRelation), normalize(expectedRelation), `Single-query category relation parity: ${label}`);
      }
      const [expected, actual] = await Promise.all([
        legacy.getProducts(filters),
        pilot.getProductsWithPrisma8(filters),
      ]);
      assert.deepEqual(normalize(actual), normalize(expected), `Prisma 8 must preserve Prisma 7: ${label}`);
    }
  } finally {
    if (created.productIds.length) {
      await prisma.product.deleteMany({ where: { id: { in: created.productIds } } });
    }
    if (created.categoryIds[1]) {
      await prisma.category.deleteMany({ where: { id: created.categoryIds[1] } });
    }
    if (created.categoryIds[0] || created.categoryIds[2]) {
      await prisma.category.deleteMany({
        where: { id: { in: [created.categoryIds[0], created.categoryIds[2]].filter(Boolean) } },
      });
    }
    await Promise.all([db.close(), prisma.$disconnect()]);
  }
});
