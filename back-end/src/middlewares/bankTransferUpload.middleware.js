import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { privateReceiptDirectory } from "../services/bankTransfer.service.js";

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2, parts: 3 },
  fileFilter(_req, file, callback) {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
    callback(allowed.has(file.mimetype) ? null : new Error("فرمت رسید باید JPG، PNG، WEBP یا AVIF باشد."), allowed.has(file.mimetype));
  },
});

const detectMime = (buffer) => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii",0,4) === "RIFF" && buffer.toString("ascii",8,12) === "WEBP") return "image/webp";
  if (buffer.length >= 12 && buffer.toString("ascii",4,8) === "ftyp" && ["avif","avis"].includes(buffer.toString("ascii",8,12))) return "image/avif";
  return null;
};

export const receivePrivateBankTransferReceipt = (req, res, next) => {
  parser.single("receipt")(req, res, async (error) => {
    if (error) {
      const status = error instanceof multer.MulterError ? 400 : 400;
      return res.status(status).json({ success: false, message: error.code === "LIMIT_FILE_SIZE" ? "حجم رسید نباید بیشتر از ۵ مگابایت باشد." : error.message || "بارگذاری رسید ناموفق بود." });
    }
    if (!req.file?.buffer) return res.status(400).json({ success: false, message: "تصویر رسید بانکی الزامی است." });
    const mime = detectMime(req.file.buffer);
    if (!mime || mime !== req.file.mimetype) return res.status(400).json({ success: false, message: "محتوای فایل با نوع تصویر ارسالی مطابقت ندارد." });
    const extension = ({ "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/avif": ".avif" })[mime];
    const filename = `${crypto.randomUUID()}${extension}`;
    try {
      await fs.mkdir(privateReceiptDirectory, { recursive: true, mode: 0o700 });
      const filePath = path.join(privateReceiptDirectory, filename);
      await fs.writeFile(filePath, req.file.buffer, { flag: "wx", mode: 0o600 });
      req.privateReceiptFile = { filename, path: filePath, size: req.file.size, mimetype: mime };
      req.file.buffer = undefined;
      return next();
    } catch {
      return res.status(500).json({ success: false, message: "ذخیره امن تصویر رسید ناموفق بود." });
    }
  });
};
