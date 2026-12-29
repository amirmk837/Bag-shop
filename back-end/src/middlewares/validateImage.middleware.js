import fs from "node:fs/promises";
import { assertRegularUploadedFile, removeUploadedFile } from "../utils/uploadPathSafety.js";
import path from "node:path";

const detectImageType = (buffer) => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp" && ["avif", "avis"].includes(buffer.toString("ascii", 8, 12))) return "avif";
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6))) return "gif";
  if (buffer.length >= 2 && buffer.toString("ascii", 0, 2) === "BM") return "bmp";
  if (buffer.length >= 4 && (buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])))) return "tiff";
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (startsWithSvgDocument(text)) return "svg";
  return null;
};

// Walk XML declarations and leading comments without a backtracking-prone regex.
const startsWithSvgDocument = (text) => {
  let cursor = 0;

  if (text.startsWith("<?xml")) {
    const declarationEnd = text.indexOf("?>", cursor + 5);
    if (declarationEnd === -1) return false;
    cursor = declarationEnd + 2;
  }

  while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;

  while (text.startsWith("<!--", cursor)) {
    const commentEnd = text.indexOf("-->", cursor + 4);
    if (commentEnd === -1) return false;
    cursor = commentEnd + 3;
    while (cursor < text.length && /\s/.test(text[cursor])) cursor += 1;
  }

  if (!text.startsWith("<svg", cursor)) return false;
  const next = text[cursor + 4];
  return next === ">" || (next !== undefined && /\s/.test(next));
};

const IMAGE_FORMATS = {
  jpeg: { mime: "image/jpeg", extensions: [".jpg", ".jpeg"] },
  png: { mime: "image/png", extensions: [".png"] },
  webp: { mime: "image/webp", extensions: [".webp"] },
  avif: { mime: "image/avif", extensions: [".avif"] },
  gif: { mime: "image/gif", extensions: [".gif"] },
  bmp: { mime: "image/bmp", extensions: [".bmp"] },
  tiff: { mime: "image/tiff", extensions: [".tif", ".tiff"] },
  svg: { mime: "image/svg+xml", extensions: [".svg"] },
};

export const validateUploadedImages = async (req, res, next) => {
  const files = [
    ...(req.file ? [req.file] : []),
    ...Object.values(req.files || {}).flat(),
  ];
  if (!files.length) return next();

  try {
    for (const file of files) {
      const safePath = await assertRegularUploadedFile(file);
      const buffer = await fs.readFile(safePath);
      const detectedType = detectImageType(buffer.subarray(0, 4096));
      const expectedFormat = IMAGE_FORMATS[detectedType];
      const extension = path.extname(file.originalname || "").toLowerCase();

      if (
        !expectedFormat ||
        file.mimetype !== expectedFormat.mime ||
        !expectedFormat.extensions.includes(extension)
      ) {
        throw new Error("محتوای فایل با نوع و پسوند تصویر مطابقت ندارد.");
      }

      if (detectedType === "svg") {
        const svg = buffer.toString("utf8");
        if (/url\s*\(|@import|<\s*(image|use)\b/i.test(svg)) {
          throw new Error("فایل SVG نباید منبع یا محتوای خارجی داشته باشد.");
        }
        if (/<\s*(script|foreignObject)\b|\bon\w+\s*=|(?:href|src)\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|(?!#)[^\s>]+)|<!DOCTYPE|<!ENTITY/i.test(svg)) {
          throw new Error("فایل SVG شامل محتوای فعال یا منبع خارجی است.");
        }
      }
    }
    return next();
  } catch (error) {
    await Promise.all(files.map((item) => removeUploadedFile(item).catch(() => {})));
    return res.status(400).json({
      success: false,
      message: error.message || "بررسی محتوای تصویر ناموفق بود.",
    });
  }
};
