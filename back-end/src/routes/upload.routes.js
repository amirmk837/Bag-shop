import express from "express";
import crypto from "node:crypto";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { validateUploadedImages } from "../middlewares/validateImage.middleware.js";
import { handleUploadError } from "../middlewares/uploadError.middleware.js";
import { convertUploadedImagesToWebp } from "../middlewares/convertUploadedImages.middleware.js";
import { limitProductImageUpload } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

const uploadDir = path.resolve("public/uploads/products");

fs.mkdirSync(uploadDir, {
  recursive: true,
});

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadDir);
  },

  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const name = `${crypto.randomUUID()}${extension}`;
    callback(null, name);
  },
});

const upload = multer({
  storage,

  fileFilter: (_req, file, callback) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
      "image/gif",
      "image/bmp",
      "image/tiff",
      "image/svg+xml",
    ];

    const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp", ".tif", ".tiff", ".svg"];
    const extension = path.extname(file.originalname).toLowerCase();

    if (!allowedTypes.includes(file.mimetype) || !allowedExtensions.includes(extension)) {
      return callback(
        new Error("فرمت‌های JPG، PNG، WEBP، AVIF، GIF، BMP، TIFF و SVG مجاز هستند."),
      );
    }

    callback(null, true);
  },

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 5,
    parts: 6,
  },
});

// =========================================
// ADMIN: PRODUCT IMAGE
// =========================================

router.post(
  "/product-image",
  requireAuth,
  requirePermission("MANAGE_PRODUCTS"),
  limitProductImageUpload,
  upload.single("image"),
  handleUploadError,
  validateUploadedImages,
  convertUploadedImagesToWebp,
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "تصویری انتخاب نشده است.",
      });
    }

    const imageUrl = `/uploads/products/${req.file.filename}`;

    return res.status(201).json({
      success: true,
      data: {
        url: imageUrl,
        filename: req.file.filename,
      },
    });
  },
);

export default router;
