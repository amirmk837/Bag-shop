import { db } from "../prisma/db.ts";
import { normalizeSiteSettings } from "./siteSettings.service.js";

const SETTINGS_ID = 1;

/**
 * Read-only Prisma ORM 8 pilot for GET /api/site-settings.
 * Keep this isolated until the runtime package/config and database contract
 * signature are provisioned by the approved deployment pipeline.
 */
export const getSiteSettingsWithPrisma8 = async () => {
  const settings = await db.orm.public.SiteSettings
    .whereUnique({ id: SETTINGS_ID })
    .first();

  return normalizeSiteSettings(settings);
};

export const closeSiteSettingsPrisma8Client = () => db.close();
