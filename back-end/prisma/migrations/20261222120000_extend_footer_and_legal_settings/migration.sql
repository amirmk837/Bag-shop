ALTER TABLE "SiteSettings"
  ADD COLUMN "contactEmail" VARCHAR(254),
  ADD COLUMN "storeAddress" VARCHAR(500),
  ADD COLUMN "mapUrl" VARCHAR(2048),
  ADD COLUMN "legalContent" TEXT,
  ADD COLUMN "legalUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "showFooterSocialLinks" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFooterContact" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFooterTrustBadges" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFooterAboutLinks" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFooterShippingLinks" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFooterCaption" BOOLEAN NOT NULL DEFAULT true;
