import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import {
  assertRegularUploadedFile,
  removeUploadedFile,
  resolveGeneratedUploadPath,
} from "../utils/uploadPathSafety.js";

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_OUTPUT_EDGE = 2400;

export const convertUploadedImagesToWebp = async (req, res, next) => {
  const files = [
    ...(req.file ? [req.file] : []),
    ...Object.values(req.files || {}).flat(),
  ];
  if (!files.length) return next();

  const converted = [];
  const temporaryPaths = [];
  try {
    for (const file of files) {
      const originalPath = await assertRegularUploadedFile(file);
      const outputPath = resolveGeneratedUploadPath(file, ".optimized.webp");
      const finalPath = resolveGeneratedUploadPath(file, ".webp");
      temporaryPaths.push({ destination: file.destination, filename: path.basename(outputPath), path: outputPath });
      const result = await sharp(originalPath, {
        limitInputPixels: MAX_INPUT_PIXELS,
        failOn: "error",
        animated: false,
      })
        .rotate()
        .resize({
          width: MAX_OUTPUT_EDGE,
          height: MAX_OUTPUT_EDGE,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 82, effort: 4, smartSubsample: true })
        .toFile(outputPath);

      if (!result.width || !result.height) {
        throw new Error("تصویر خروجی معتبر نیست.");
      }

      const finalName = path.basename(finalPath);
      await fs.rename(outputPath, finalPath);
      if (originalPath !== finalPath) await removeUploadedFile(file);

      file.filename = finalName;
      file.path = finalPath;
      file.mimetype = "image/webp";
      file.size = result.size;
      file.webp = { width: result.width, height: result.height };
      converted.push(file);
    }
    return next();
  } catch (error) {
    await Promise.all(files.map((file) => removeUploadedFile(file).catch(() => {})));
    await Promise.all(converted.map((file) => removeUploadedFile(file).catch(() => {})));
    await Promise.all(temporaryPaths.map((file) => removeUploadedFile(file).catch(() => {})));
    return res.status(400).json({
      success: false,
      message: "پردازش تصویر ناموفق بود. فایل تصویر معتبر و غیرمتحرک ارسال کنید.",
    });
  }
};
