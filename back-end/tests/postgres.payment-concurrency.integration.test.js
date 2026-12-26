import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { assertNoPendingCustomerPayment } from "../src/services/paymentConcurrency.guard.js";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

integrationTest("Prisma AdminNotification model deduplicates concurrent event keys", async () => {
  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });
  const eventKey = `payment:integration-test:${randomUUID()}:paid`;

  try {
    const attempts = await Promise.all(
      Array.from({ length: 32 }, () =>
        prisma.adminNotification.createMany({
          data: [{
            eventKey,
            type: "PAYMENT_PAID",
            title: "Integration test payment",
            message: "Concurrent duplicate event test.",
            metadata: { source: "postgres-integration-test" },
          }],
          skipDuplicates: true,
        }),
      ),
    );

    const inserted = attempts.reduce((total, result) => total + result.count, 0);
    const stored = await prisma.adminNotification.count({ where: { eventKey } });

    assert.equal(inserted, 1, "exactly one concurrent Prisma write must insert the event");
    assert.equal(stored, 1, "the real AdminNotification model must retain one event row");
  } finally {
    await prisma.adminNotification.deleteMany({ where: { eventKey } }).catch(() => {});
    await prisma.$disconnect();
  }
});

integrationTest("PostgreSQL conditional payment claim allows only one concurrent winner", async () => {
  const pool = new Pool({ connectionString, max: 12 });
  const schema = `payment_claim_it_${randomUUID().replaceAll("-", "")}`;
  const quotedSchema = `"${schema}"`;

  try {
    await pool.query(`CREATE SCHEMA ${quotedSchema}`);
    await pool.query(`
      CREATE TABLE ${quotedSchema}."Payment" (
        "id" INTEGER PRIMARY KEY,
        "status" VARCHAR(20) NOT NULL
      )
    `);
    await pool.query(`INSERT INTO ${quotedSchema}."Payment" ("id", "status") VALUES (1, 'REQUESTED')`);

    const claims = await Promise.all(
      Array.from({ length: 24 }, () =>
        pool.query(
          `UPDATE ${quotedSchema}."Payment"
           SET "status" = 'PAID'
           WHERE "id" = 1 AND "status" = 'REQUESTED'
           RETURNING "id"`,
        ),
      ),
    );

    const winners = claims.reduce((total, result) => total + result.rowCount, 0);
    assert.equal(winners, 1, "only one request may claim the REQUESTED payment");
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(() => {});
    await pool.end();
  }
});


integrationTest("concurrent payment starts for one customer create at most one unresolved order/payment", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let userId;
  const createdOrderIds = [];

  try {
    const user = await prisma.user.create({
      data: {
        username: `it_payment_guard_${randomUUID().slice(0, 12)}`,
        passwordHash: "integration-test-only",
      },
      select: { id: true },
    });
    userId = user.id;

    const attempts = await Promise.all(
      Array.from({ length: 20 }, async () => {
        for (let retry = 0; retry < 8; retry += 1) {
          try {
            return await prisma.$transaction(async (tx) => {
              await assertNoPendingCustomerPayment(tx, userId);
              const order = await tx.order.create({
                data: { userId, status: "PENDING", totalAmount: 1000n },
                select: { id: true },
              });
              await tx.payment.create({
                data: {
                  orderId: order.id,
                  provider: "ZARINPAL",
                  status: "CREATED",
                  amountRial: 10000,
                },
              });
              return { outcome: "created", orderId: order.id };
            }, { isolationLevel: "Serializable" });
          } catch (error) {
            if (error?.code === "P2034" && retry < 7) continue;
            if (error?.status === 409) return { outcome: "blocked" };
            throw error;
          }
        }
        throw new Error("Payment start serialization retry limit exceeded.");
      }),
    );

    createdOrderIds.push(...attempts.filter((item) => item.orderId).map((item) => item.orderId));
    assert.equal(attempts.filter((item) => item.outcome === "created").length, 1);
    assert.equal(attempts.filter((item) => item.outcome === "blocked").length, 19);
    assert.equal(await prisma.order.count({ where: { userId, status: "PENDING" } }), 1);
    assert.equal(
      await prisma.payment.count({
        where: {
          order: { userId, status: "PENDING" },
          provider: "ZARINPAL",
          status: { in: ["CREATED", "REQUESTING", "REQUESTED"] },
        },
      }),
      1,
    );
  } finally {
    if (userId) {
      await prisma.payment.deleteMany({ where: { order: { userId } } }).catch(() => {});
      await prisma.order.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
});
