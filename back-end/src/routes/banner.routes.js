import express from "express";
import crypto from "node:crypto";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";

import {
  activateBannerController,
  createBannerController,
  deleteBannerController,
  getActiveBannerController,
  getAdminBannersController,
  updateBannerController,
} from "../controllers/banner.controller.js";

import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { validateUploadedImages } from "../middlewares/validateImage.middleware.js";
import { handleUploadError } from "../middlewares/uploadError.middleware.js";
import { convertUploadedImagesToWebp } from "../middlewares/convertUploadedImages.middleware.js";
import { limitBannerAdmin, limitBannerImageUpload } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

const uploadDir = path.resolve("public/uploads/banners");

fs.mkdirSync(uploadDir, {
  recursive: true,
});

const extensionByMime = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/bmp": ".bmp",
  "image/tiff": ".tiff",
  "image/svg+xml": ".svg",
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadDir);
  },

  filename: (_req, file, callback) => {
    const extension = extensionByMime[file.mimetype];

    if (!extension) {
      return callback(new Error("فرمت تصویر مجاز نیست."));
    }

    const uniqueName = `banner-${crypto.randomUUID()}${extension}`;

    callback(null, uniqueName);
  },
});

const upload = multer({
  storage,

  fileFilter: (_req, file, callback) => {
    if (!extensionByMime[file.mimetype]) {
      return callback(
        new Error("فرمت‌های JPG، PNG، WEBP، AVIF، GIF، BMP، TIFF و SVG مجاز هستند."),
      );
    }

    callback(null, true);
  },

  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 2,
  },
});

const uploadBannerImages = (req, res, next) => {
  upload.fields([
    { name: "desktopImage", maxCount: 1 },
    { name: "mobileImage", maxCount: 1 },
  ])(req, res, (error) => {
    if (error) return handleUploadError(error, req, res, next);
    next();
  });
};

// بنر فعال برای صفحه عمومی فروشگاه
router.get("/active", getActiveBannerController);

// بقیه مسیرها فقط برای ادمین
router.use(requireAuth, requirePermission("MANAGE_BANNERS"), limitBannerAdmin);

router.get("/", getAdminBannersController);

router.post("/", limitBannerImageUpload, uploadBannerImages, validateUploadedImages, convertUploadedImagesToWebp, createBannerController);

router.patch("/:id", updateBannerController);

router.patch("/:id/activate", activateBannerController);

router.delete("/:id", deleteBannerController);

export default router;
