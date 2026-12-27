import express from "express";
import { config } from "../config/env.js";
import prisma from "../config/prisma.js";
import {
  buildSitemapXml,
  resolveSitemapCacheControl,
  resolveSitemapSiteUrl,
} from "../utils/sitemapXml.js";

const router = express.Router();
const MAX_SITEMAP_URLS = 50_000;

router.get("/sitemap.xml", async (_req, res) => {
  try {
    const [products, categories] = await Promise.all([
      prisma.product.findMany({
        select: { productCode: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: MAX_SITEMAP_URLS,
      }),
      prisma.category.findMany({
        select: { slug: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: MAX_SITEMAP_URLS,
      }),
    ]);

    const siteUrl = resolveSitemapSiteUrl({
      frontendUrl: config.FRONTEND_URL || (config.IS_STAGING ? "" : "https://persoona.ir"),
      isStaging: config.IS_STAGING,
    });
    const xml = buildSitemapXml({ siteUrl, products, categories });

    return res
      .status(200)
      .set({
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": resolveSitemapCacheControl({ isStaging: config.IS_STAGING }),
        "X-Content-Type-Options": "nosniff",
      })
      .send(xml);
  } catch (error) {
    console.error("Sitemap generation failed:", {
      errorType: error?.name || "Error",
    });
    return res.status(500).type("text/plain").send("Sitemap temporarily unavailable.");
  }
});

export default router;
