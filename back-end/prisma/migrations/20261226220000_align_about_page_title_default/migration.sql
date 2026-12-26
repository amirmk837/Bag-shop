-- Keep the database column default aligned with schema.prisma.
-- Existing AboutPage content was normalized by the prior data migration.
ALTER TABLE "AboutPage"
  ALTER COLUMN "title" SET DEFAULT 'درباره Persoona';
