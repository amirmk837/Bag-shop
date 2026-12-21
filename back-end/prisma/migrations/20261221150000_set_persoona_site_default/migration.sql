ALTER TABLE "SiteSettings"
ALTER COLUMN "storeName" SET DEFAULT 'Persoona';

UPDATE "SiteSettings"
SET "storeName" = 'Persoona'
WHERE "storeName" = 'فروشگاه کاظمی';

UPDATE "SiteSettings"
SET "footerCaption" = replace("footerCaption", 'فروشگاه کاظمی', 'Persoona')
WHERE "footerCaption" LIKE '%فروشگاه کاظمی%';
