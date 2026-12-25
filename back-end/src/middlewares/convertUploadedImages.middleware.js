import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";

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
      const parsed = path.parse(file.path);
      const outputPath = path.join(parsed.dir, `${parsed.name}.optimized.webp`);
      temporaryPaths.push(outputPath);
      const result = await sharp(file.path, {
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

      const finalName = `${parsed.name}.webp`;
      const finalPath = path.join(parsed.dir, finalName);
      const originalPath = file.path;
      await fs.rename(outputPath, finalPath);
      if (originalPath !== finalPath) await fs.unlink(originalPath);

      file.filename = finalName;
      file.path = finalPath;
      file.destination = parsed.dir;
      file.mimetype = "image/webp";
      file.size = result.size;
      file.webp = { width: result.width, height: result.height };
      converted.push(file);
    }
    return next();
  } catch (error) {
    await Promise.all(files.map((file) => fs.unlink(file.path).catch(() => {})));
    await Promise.all(converted.map((file) => fs.unlink(file.path).catch(() => {})));
    await Promise.all(temporaryPaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
    return res.status(400).json({
      success: false,
      message: "پردازش تصویر ناموفق بود. فایل تصویر معتبر و غیرمتحرک ارسال کنید.",
    });
  }
};
