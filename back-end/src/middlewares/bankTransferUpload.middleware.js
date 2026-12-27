import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { privateReceiptDirectory } from "../services/bankTransfer.service.js";
import { detectBankTransferReceiptMime } from "../utils/bankTransfer.rules.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2, parts: 3 },
  fileFilter(_req, file, callback) {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
    callback(allowed.has(file.mimetype) ? null : new Error("فرمت رسید باید JPG، PNG، WEBP یا AVIF باشد."), allowed.has(file.mimetype));
  },
});

export const receivePrivateBankTransferReceipt = (req, res, next) => {
  parser.single("receipt")(req, res, async (error) => {
    if (error) {
      const status = error instanceof multer.MulterError ? 400 : 400;
      return res.status(status).json({ success: false, message: error.code === "LIMIT_FILE_SIZE" ? "حجم رسید نباید بیشتر از ۵ مگابایت باشد." : error.message || "بارگذاری رسید ناموفق بود." });
    }
    if (!req.file?.buffer) return res.status(400).json({ success: false, message: "تصویر رسید بانکی الزامی است." });
    const mime = detectBankTransferReceiptMime(req.file.buffer);
    if (!mime || mime !== req.file.mimetype) return res.status(400).json({ success: false, message: "محتوای فایل با نوع تصویر ارسالی مطابقت ندارد." });
    if (!Buffer.isBuffer(req.file.buffer) || req.file.buffer.length < 1 || req.file.buffer.length > 5 * 1024 * 1024 || req.file.size !== req.file.buffer.length) {
      return res.status(400).json({ success: false, message: "محتوای رسید معتبر نیست." });
    }
    const extension = ({ "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/avif": ".avif" })[mime];
    const filename = `${crypto.randomUUID()}${extension}`;
    let createdFilePath = null;
    try {
      await fs.mkdir(privateReceiptDirectory, { recursive: true, mode: 0o700 });
      await fs.chmod(privateReceiptDirectory, 0o700);
      const canonicalDirectory = await fs.realpath(privateReceiptDirectory);
      const filePath = path.resolve(canonicalDirectory, filename);
      if (path.dirname(filePath) !== canonicalDirectory || path.basename(filePath) !== filename) {
        throw new Error("Private receipt path escaped its storage directory.");
      }
      const handle = await fs.open(filePath, "wx", 0o600);
      createdFilePath = filePath;
      try {
        await handle.writeFile(req.file.buffer);
      } finally {
        await handle.close();
      }
      req.privateReceiptFile = { filename, path: filePath, size: req.file.size, mimetype: mime };
      req.file.buffer = undefined;
      return next();
    } catch {
      if (createdFilePath) await fs.unlink(createdFilePath).catch(() => {});
      return res.status(500).json({ success: false, message: "ذخیره امن تصویر رسید ناموفق بود." });
    }
  });
};
