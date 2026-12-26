import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { reserveStock } from "../src/services/stock.service.js";
import { releaseOrderStockOnce } from "../src/services/orderStock.service.js";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

const withSerializableRetry = async (prisma, operation) => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      return await prisma.$transaction(operation, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error?.code === "P2034" && attempt < 5) continue;
      throw error;
    }
  }
  throw new Error("Serializable stock reservation retry limit exceeded.");
};

const createProduct = (prisma, count, suffix) => prisma.product.create({
  data: {
    productCode: `IT-${suffix}-${randomUUID().slice(0, 8)}`,
    title: "Integration stock fixture",
    brand: "Persoona Test",
    count,
    price: 1000n,
    images: [],
  },
  select: { id: true },
});

integrationTest("concurrent reservations never oversell aggregate product stock", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let productId;
  try {
    const product = await createProduct(prisma, 7, "aggregate");
    productId = product.id;

    const attempts = await Promise.all(
      Array.from({ length: 24 }, async () => {
        try {
          await withSerializableRetry(prisma, (tx) =>
            reserveStock(tx, { productId, quantity: 1, title: "aggregate fixture" }),
          );
          return "reserved";
        } catch (error) {
          if (error.status === 409) return "insufficient";
          throw error;
        }
      }),
    );

    const stored = await prisma.product.findUnique({ where: { id: productId } });
    assert.equal(attempts.filter((result) => result === "reserved").length, 7);
    assert.equal(attempts.filter((result) => result === "insufficient").length, 17);
    assert.equal(stored.count, 0);
  } finally {
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$disconnect();
  }
});

integrationTest("concurrent color reservations keep color and aggregate stock consistent", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let productId;
  try {
    const product = await createProduct(prisma, 5, "color");
    productId = product.id;
    await prisma.productColorStock.create({
      data: { productId, color: "black", count: 3 },
    });

    const attempts = await Promise.all(
      Array.from({ length: 12 }, async () => {
        try {
          await withSerializableRetry(prisma, (tx) =>
            reserveStock(tx, {
              productId,
              color: "black",
              quantity: 1,
              title: "color fixture",
            }),
          );
          return "reserved";
        } catch (error) {
          if (error.status === 409) return "insufficient";
          throw error;
        }
      }),
    );

    const [storedProduct, storedColor] = await Promise.all([
      prisma.product.findUnique({ where: { id: productId } }),
      prisma.productColorStock.findUnique({
        where: { productId_color: { productId, color: "black" } },
      }),
    ]);

    assert.equal(attempts.filter((result) => result === "reserved").length, 3);
    assert.equal(attempts.filter((result) => result === "insufficient").length, 9);
    assert.equal(storedColor.count, 0);
    assert.equal(storedProduct.count, 2);
  } finally {
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$disconnect();
  }
});


integrationTest("concurrent order stock release restores inventory exactly once", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let productId;
  let orderId;
  try {
    const product = await createProduct(prisma, 0, "release");
    productId = product.id;
    await prisma.productColorStock.create({ data: { productId, color: "black", count: 0 } });
    const order = await prisma.order.create({
      data: {
        totalAmount: 2000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: "IT-RELEASE-" + randomUUID().slice(0, 8),
            title: "release fixture",
            color: "black",
            unitPrice: 1000n,
            quantity: 2,
            subtotal: 2000n,
          }],
        },
      },
      include: { items: true },
    });
    orderId = order.id;

    const { releaseOrderStockOnce } = await import("../src/services/orderStock.service.js");
    const results = await Promise.all(
      Array.from({ length: 8 }, async () => {
        try {
          await withSerializableRetry(prisma, (tx) => releaseOrderStockOnce(tx, order));
          return "released";
        } catch (error) {
          if (error.status === 409) return "already-released";
          throw error;
        }
      }),
    );

    const [storedOrder, storedProduct, storedColor] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.product.findUnique({ where: { id: productId } }),
      prisma.productColorStock.findUnique({ where: { productId_color: { productId, color: "black" } } }),
    ]);
    assert.equal(results.filter((value) => value === "released").length, 1);
    assert.equal(results.filter((value) => value === "already-released").length, 7);
    assert.ok(storedOrder.stockReleasedAt instanceof Date);
    assert.equal(storedProduct.count, 2);
    assert.equal(storedColor.count, 2);
  } finally {
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("cancelled order inventory can be safely reserved again on reactivation", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let productId;
  let orderId;

  try {
    const product = await createProduct(prisma, 5, "reactivate");
    productId = product.id;

    await withSerializableRetry(prisma, (tx) =>
      reserveStock(tx, { productId, quantity: 2, title: "reactivation fixture" }),
    );

    const order = await prisma.order.create({
      data: {
        totalAmount: 2000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-REACTIVATE-${randomUUID().slice(0, 8)}`,
            title: "reactivation fixture",
            unitPrice: 1000n,
            quantity: 2,
            subtotal: 2000n,
          }],
        },
      },
      include: { items: true },
    });
    orderId = order.id;

    await withSerializableRetry(prisma, async (tx) => {
      await releaseOrderStockOnce(tx, order);
      await tx.order.update({
        where: { id: orderId },
        data: { status: "CANCELLED" },
      });
    });

    const cancelled = await prisma.order.findUnique({ where: { id: orderId } });
    assert.equal(cancelled.status, "CANCELLED");
    assert.ok(cancelled.stockReleasedAt instanceof Date);

    await withSerializableRetry(prisma, async (tx) => {
      await reserveStock(tx, {
        productId,
        quantity: 2,
        title: "reactivation fixture",
      });
      await tx.order.update({
        where: { id: orderId },
        data: { status: "PENDING", stockReleasedAt: null },
      });
    });

    const [reactivated, storedProduct] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.product.findUnique({ where: { id: productId } }),
    ]);
    assert.equal(reactivated.status, "PENDING");
    assert.equal(reactivated.stockReleasedAt, null);
    assert.equal(storedProduct.count, 3);
  } finally {
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});

integrationTest("failed partial inventory release rolls back its one-time claim", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let productId;
  let orderId;

  try {
    const product = await createProduct(prisma, 0, "release-rollback");
    productId = product.id;
    await prisma.productColorStock.create({
      data: { productId, color: "blue", count: 0 },
    });

    const order = await prisma.order.create({
      data: {
        totalAmount: 1000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-ROLLBACK-${randomUUID().slice(0, 8)}`,
            title: "missing color fixture",
            color: "black",
            unitPrice: 1000n,
            quantity: 1,
            subtotal: 1000n,
          }],
        },
      },
      include: { items: true },
    });
    orderId = order.id;

    await assert.rejects(
      withSerializableRetry(prisma, (tx) => releaseOrderStockOnce(tx, order)),
      (error) => error.status === 409,
    );

    const [storedOrder, storedProduct] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.product.findUnique({ where: { id: productId } }),
    ]);
    assert.equal(storedOrder.stockReleasedAt, null);
    assert.equal(storedProduct.count, 0);
  } finally {
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});
