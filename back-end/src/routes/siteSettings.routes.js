import express from "express";
import { resolveSiteUploadPath } from "../utils/siteUploadPath.js";
import crypto from "node:crypto";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { validateUploadedImages } from "../middlewares/validateImage.middleware.js";
import { handleUploadError } from "../middlewares/uploadError.middleware.js";
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";
import { convertUploadedImagesToWebp } from "../middlewares/convertUploadedImages.middleware.js";
import { getSiteSettings } from "../services/siteSettings.service.js";
import {
  getSiteSettingsController,
  updateSiteSettingsController,
} from "../controllers/siteSettings.controller.js";

const router = express.Router();
const limitSiteSettingsUpdates = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
});
const limitPublicSiteSettingsReads = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 600,
  scope: "public-site-settings-reads",
});
const uploadDir = path.resolve("public/uploads/site");
fs.mkdirSync(uploadDir, { recursive: true });

const extensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
  "image/tiff": ".tiff",
  "image/svg+xml": ".svg",
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadDir),
    filename: (_req, file, callback) => {
      const extension = extensions[file.mimetype];
      if (!extension) return callback(new Error("فرمت تصویر مجاز نیست."));
      callback(null, `site-${crypto.randomUUID()}${extension}`);
    },
  }),
  fileFilter: (_req, file, callback) =>
    extensions[file.mimetype]
      ? callback(null, true)
      : callback(new Error("فرمت‌های JPG، PNG، WEBP، AVIF، GIF، BMP، TIFF و SVG مجاز هستند.")),
  limits: {
    fileSize: 3 * 1024 * 1024,
    files: 2,
    fields: 30,
    parts: 32,
  },
});

const parseSiteSettingsUpload = (req, res, next) => {
  upload.fields([
    { name: "logo", maxCount: 1 },
    { name: "footerLogo", maxCount: 1 },
  ])(req, res, (error) => {
    if (error) return handleUploadError(error, req, res, next);
    return next();
  });
};

router.get("/favicon", limitPublicSiteSettingsReads, async (_req, res) => {
  try {
    const settings = await getSiteSettings();
    const logoUrl = settings.logoUrl;
    const faviconPath = resolveSiteUploadPath(logoUrl);
    if (!faviconPath) return res.sendStatus(404);
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.type(path.extname(faviconPath));
    return res.sendFile(faviconPath);
  } catch (error) {
    console.error("Site favicon error:", error);
    return res.sendStatus(500);
  }
});

router.get("/", limitPublicSiteSettingsReads, getSiteSettingsController);

router.put(
  "/",
  requireAuth,
  requirePermission("MANAGE_SITE_SETTINGS"),
  limitSiteSettingsUpdates,
  parseSiteSettingsUpload,
  handleUploadError,
  validateUploadedImages,
  convertUploadedImagesToWebp,
  updateSiteSettingsController,
);

export default router;
