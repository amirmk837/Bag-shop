import { db } from "../prisma/db.ts";

const socialLinkFields = [
  "id",
  "platform",
  "label",
  "url",
  "channelName",
  "isActive",
  "sortOrder",
];

const footerTrustBadgeFields = [
  "id",
  "title",
  "imageUrl",
  "altText",
  "linkUrl",
  "sortOrder",
];

export const getPublicFaqItemsWithPrisma8 = () =>
  db.orm.public.FaqItem
    .where({ isActive: true })
    .orderBy([(item) => item.sortOrder.asc(), (item) => item.id.asc()])
    .select("id", "question", "answer", "linkText", "linkUrl")
    .all();

export const getAdminFaqItemsWithPrisma8 = () =>
  db.orm.public.FaqItem
    .orderBy([(item) => item.sortOrder.asc(), (item) => item.id.asc()])
    .all();

export const getActiveBannersWithPrisma8 = () =>
  db.orm.public.Banner
    .where({ isActive: true })
    .orderBy([(banner) => banner.createdAt.asc(), (banner) => banner.id.asc()])
    .all();

export const getAdminBannersWithPrisma8 = async () => {
  const banners = await db.orm.public.Banner
    .orderBy([(banner) => banner.updatedAt.desc(), (banner) => banner.id.desc()])
    .all();

  // Prisma 8's current PostgreSQL field ordering does not expose desc() for Boolean fields.
  // Keep the legacy Prisma 7 ordering exactly by applying the Boolean primary key in memory.
  return banners.sort((left, right) =>
    Number(right.isActive) - Number(left.isActive) ||
    right.updatedAt.getTime() - left.updatedAt.getTime() ||
    right.id - left.id
  );
};

export const getPublicSocialLinksWithPrisma8 = () =>
  db.orm.public.SocialLink
    .where({ isActive: true })
    .where((link) => link.url.isNotNull())
    .orderBy([(link) => link.sortOrder.asc(), (link) => link.id.asc()])
    .select(...socialLinkFields)
    .all();

export const getAdminSocialLinksWithPrisma8 = () =>
  db.orm.public.SocialLink
    .orderBy([(link) => link.sortOrder.asc(), (link) => link.id.asc()])
    .select(...socialLinkFields)
    .all();

export const getPublicFooterTrustBadgesWithPrisma8 = () =>
  db.orm.public.FooterTrustBadge
    .where({ isActive: true })
    .orderBy([(badge) => badge.sortOrder.asc(), (badge) => badge.id.asc()])
    .select(...footerTrustBadgeFields)
    .all();

export const getAdminFooterTrustBadgesWithPrisma8 = () =>
  db.orm.public.FooterTrustBadge
    .orderBy([(badge) => badge.sortOrder.asc(), (badge) => badge.id.asc()])
    .all();
