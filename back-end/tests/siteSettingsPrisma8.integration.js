import test from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("Prisma ORM 8 reads SiteSettings written by Prisma 7 without changing the stored contract", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { db }, legacyService, prisma8Service] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/prisma/db.ts"),
    import("../src/services/siteSettings.service.js"),
    import("../src/services/siteSettings.prisma8.service.js"),
  ]);

  const previous = await prisma.siteSettings.findUnique({ where: { id: 1 } });
  const legalUpdatedAt = new Date("2026-12-26T12:34:56.789Z");
  const storeBenefits = [
    { icon: "◈", title: "CI choice", detail: "Cross-client JSON read" },
    { icon: "٪", title: "CI offer", detail: "Stable JSON values" },
  ];

  try {
    await prisma.siteSettings.deleteMany({ where: { id: 1 } });

    const emptyRead = await db.orm.public.SiteSettings
      .whereUnique({ id: 1 })
      .first();
    assert.equal(emptyRead, null, "Prisma 8 must return null for a missing singleton row.");
    assert.deepEqual(
      JSON.parse(JSON.stringify(await prisma8Service.getSiteSettingsWithPrisma8())),
      JSON.parse(JSON.stringify(await legacyService.getSiteSettings())),
      "The Prisma 8 service must preserve the legacy defaults when the singleton row is absent.",
    );

    await prisma.siteSettings.create({
      data: {
        id: 1,
        storeName: "Prisma 8 integration fixture",
        phone: "+989120000000",
        legalContent: "CI legal content — cross-client compatibility",
        legalUpdatedAt,
        storeBenefits,
        supportHours: { saturday: { open: "09:00", close: "17:00" } },
      },
    });

    const [prisma7Read, prisma8Read, prisma8ServiceRead] = await Promise.all([
      prisma.siteSettings.findUnique({ where: { id: 1 } }),
      db.orm.public.SiteSettings.whereUnique({ id: 1 }).first(),
      prisma8Service.getSiteSettingsWithPrisma8(),
    ]);

    assert.ok(prisma8Read, "Prisma 8 must see the row committed by Prisma 7.");
    assert.deepEqual(
      JSON.parse(JSON.stringify(prisma8ServiceRead)),
      JSON.parse(JSON.stringify(await legacyService.getSiteSettings())),
      "The Prisma 8 service must preserve the complete legacy API data contract.",
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(prisma8Read)),
      JSON.parse(JSON.stringify(prisma7Read)),
      "Both clients must return the same JSON-serialized field values.",
    );
    assert.equal(prisma8Read.storeName, "Prisma 8 integration fixture");
    assert.equal(prisma8Read.legalUpdatedAt.toISOString(), legalUpdatedAt.toISOString());
    assert.deepEqual(prisma8Read.storeBenefits, storeBenefits);
    assert.deepEqual(prisma8Read.supportHours, { saturday: { open: "09:00", close: "17:00" } });
  } finally {
    if (previous) {
      const { id: _id, updatedAt: _updatedAt, ...restoreData } = previous;
      await prisma.siteSettings.upsert({
        where: { id: 1 },
        create: previous,
        update: restoreData,
      });
    } else {
      await prisma.siteSettings.deleteMany({ where: { id: 1 } });
    }
    await Promise.all([prisma8Service.closeSiteSettingsPrisma8Client(), prisma.$disconnect()]);
  }
});
