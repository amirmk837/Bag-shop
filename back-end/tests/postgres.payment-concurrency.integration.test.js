import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

integrationTest("PostgreSQL deduplicates concurrent notification event keys", async () => {
  const pool = new Pool({ connectionString, max: 12 });
  const schema = `notification_it_${randomUUID().replaceAll("-", "")}`;
  const quotedSchema = `"${schema}"`;

  try {
    await pool.query(`CREATE SCHEMA ${quotedSchema}`);
    await pool.query(`
      CREATE TABLE ${quotedSchema}."AdminNotification" (
        "id" BIGSERIAL PRIMARY KEY,
        "eventKey" VARCHAR(180) NOT NULL UNIQUE,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const eventKey = "payment:integration-test:paid";
    const attempts = await Promise.all(
      Array.from({ length: 32 }, () =>
        pool.query(
          `INSERT INTO ${quotedSchema}."AdminNotification" ("eventKey")
           VALUES ($1) ON CONFLICT ("eventKey") DO NOTHING RETURNING "id"`,
          [eventKey],
        ),
      ),
    );

    const inserted = attempts.reduce((total, result) => total + result.rowCount, 0);
    const stored = await pool.query(
      `SELECT COUNT(*)::int AS count FROM ${quotedSchema}."AdminNotification" WHERE "eventKey" = $1`,
      [eventKey],
    );

    assert.equal(inserted, 1, "exactly one concurrent request must insert the event");
    assert.equal(stored.rows[0].count, 1, "the database must retain one event row");
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`).catch(() => {});
    await pool.end();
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
