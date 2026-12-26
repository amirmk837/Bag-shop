import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";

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
