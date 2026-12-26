import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";
const json = (value) => JSON.parse(JSON.stringify(value));

test("Prisma ORM 8 content read pilots match Prisma 7 across FAQ, banners, social links and footer badges", {
  skip: !enabled,
  timeout: 60000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { db }, pilot] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/prisma/db.ts"),
    import("../src/services/contentRead.prisma8.service.js"),
  ]);

  const suffix = randomUUID();
  const created = { faq: [], banners: [], social: [], badges: [], categories: [] };

  try {
    const faqRows = await Promise.all([
      prisma.faqItem.create({ data: { question: `Prisma8 fixture A ${suffix}`, answer: "active-low", sortOrder: 2, isActive: true, linkText: "read", linkUrl: "/help/a" } }),
      prisma.faqItem.create({ data: { question: `Prisma8 fixture B ${suffix}`, answer: "inactive", sortOrder: 1, isActive: false } }),
      prisma.faqItem.create({ data: { question: `Prisma8 fixture C ${suffix}`, answer: "active-high", sortOrder: 1, isActive: true } }),
    ]);
    created.faq.push(...faqRows.map((row) => row.id));

    const bannerRows = await Promise.all([
      prisma.banner.create({ data: { name: `Prisma8 fixture active ${suffix}`, imageUrl: "/uploads/banners/prisma8-fixture.jpg", isActive: true, createdAt: new Date("2026-01-02T00:00:00.000Z") } }),
      prisma.banner.create({ data: { name: `Prisma8 fixture inactive ${suffix}`, imageUrl: "/uploads/banners/prisma8-fixture.jpg", isActive: false, createdAt: new Date("2026-01-01T00:00:00.000Z") } }),
    ]);
    created.banners.push(...bannerRows.map((row) => row.id));

    const socialRows = await Promise.all([
      prisma.socialLink.create({ data: { platform: `PRISMA8_A_${suffix}`, label: "Active URL", url: "https://example.com/a", channelName: "channel-a", isActive: true, sortOrder: 2 } }),
      prisma.socialLink.create({ data: { platform: `PRISMA8_B_${suffix}`, label: "Inactive URL", url: "https://example.com/b", isActive: false, sortOrder: 1 } }),
      prisma.socialLink.create({ data: { platform: `PRISMA8_C_${suffix}`, label: "Active without URL", url: null, isActive: true, sortOrder: 1 } }),
    ]);
    created.social.push(...socialRows.map((row) => row.platform));

    const badgeRows = await Promise.all([
      prisma.footerTrustBadge.create({ data: { title: `Prisma8 active ${suffix}`, imageUrl: "/uploads/footer-trust/prisma8-fixture-a.svg", altText: "active", linkUrl: "https://example.com", sortOrder: 2, isActive: true } }),
      prisma.footerTrustBadge.create({ data: { title: `Prisma8 inactive ${suffix}`, imageUrl: "/uploads/footer-trust/prisma8-fixture-b.svg", altText: "inactive", sortOrder: 1, isActive: false } }),
    ]);
    created.badges.push(...badgeRows.map((row) => row.id));

    const categoryParent = await prisma.category.create({
      data: { name: `Prisma8 parent ${suffix}`, slug: `prisma8-parent-${suffix}`, sortOrder: 3 },
      select: { id: true },
    });
    created.categories.push(categoryParent.id);
    const categoryChild = await prisma.category.create({
      data: { name: `Prisma8 child ${suffix}`, slug: `prisma8-child-${suffix}`, parentId: categoryParent.id, sortOrder: 1 },
      select: { id: true },
    });
    created.categories.push(categoryChild.id);

    const categoryPilot = await import("../src/services/category.prisma8.service.js");
    const comparisons = [
      ["admin categories", () => prisma.category.findMany({
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: {
          id: true, name: true, slug: true, image: true, parentId: true, sortOrder: true,
          createdAt: true, updatedAt: true,
          parent: { select: { id: true, name: true, slug: true } },
          children: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true, slug: true, image: true, parentId: true, sortOrder: true } },
          _count: { select: { products: true, children: true } },
        },
      }), categoryPilot.getCategoriesWithPrisma8],
      ["public FAQ", () => prisma.faqItem.findMany({ where: { isActive: true }, select: { id: true, question: true, answer: true, linkText: true, linkUrl: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getPublicFaqItemsWithPrisma8],
      ["admin FAQ", () => prisma.faqItem.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getAdminFaqItemsWithPrisma8],
      ["active banners", () => prisma.banner.findMany({ where: { isActive: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }), pilot.getActiveBannersWithPrisma8],
      ["admin banners", () => prisma.banner.findMany({ orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }, { id: "desc" }] }), pilot.getAdminBannersWithPrisma8],
      ["public social links", () => prisma.socialLink.findMany({ where: { url: { not: null }, isActive: true }, select: { id: true, platform: true, label: true, url: true, channelName: true, isActive: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getPublicSocialLinksWithPrisma8],
      ["admin social links", () => prisma.socialLink.findMany({ select: { id: true, platform: true, label: true, url: true, channelName: true, isActive: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getAdminSocialLinksWithPrisma8],
      ["public footer badges", () => prisma.footerTrustBadge.findMany({ where: { isActive: true }, select: { id: true, title: true, imageUrl: true, altText: true, linkUrl: true, sortOrder: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getPublicFooterTrustBadgesWithPrisma8],
      ["admin footer badges", () => prisma.footerTrustBadge.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }] }), pilot.getAdminFooterTrustBadgesWithPrisma8],
    ];

    for (const [label, prisma7Read, prisma8Read] of comparisons) {
      assert.deepEqual(json(await prisma8Read()), json(await prisma7Read()), `Prisma 8 ${label} must preserve the Prisma 7 result, projection and ordering.`);
    }
  } finally {
    if (created.categories[1]) {
      await prisma.category.deleteMany({ where: { id: created.categories[1] } });
    }
    if (created.categories[0]) {
      await prisma.category.deleteMany({ where: { id: created.categories[0] } });
    }
    await Promise.all([
      prisma.faqItem.deleteMany({ where: { id: { in: created.faq } } }),
      prisma.banner.deleteMany({ where: { id: { in: created.banners } } }),
      prisma.socialLink.deleteMany({ where: { platform: { in: created.social } } }),
      prisma.footerTrustBadge.deleteMany({ where: { id: { in: created.badges } } }),
    ]);
    await Promise.all([db.close(), prisma.$disconnect()]);
  }
});
