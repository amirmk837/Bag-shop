import path from "node:path";
import { fileURLToPath } from "node:url";

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SITE_UPLOAD_DIRECTORY = path.join(BACKEND_ROOT, "public", "uploads", "site");

const SITE_UPLOAD_URL_PREFIX = "/uploads/site/";
const SITE_UPLOAD_FILENAME = /^site-[a-z0-9_-]+\.(?:jpg|jpeg|png|webp|avif|gif|bmp|tiff|svg)$/i;

export const resolveSiteUploadPath = (imageUrl) => {
  if (typeof imageUrl !== "string" || !imageUrl.startsWith(SITE_UPLOAD_URL_PREFIX)) {
    return null;
  }

  const filename = imageUrl.slice(SITE_UPLOAD_URL_PREFIX.length);
  if (!SITE_UPLOAD_FILENAME.test(filename)) return null;

  const resolvedPath = path.resolve(SITE_UPLOAD_DIRECTORY, filename);
  const relativePath = path.relative(SITE_UPLOAD_DIRECTORY, resolvedPath);

  if (!relativePath || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    return null;
  }

  return resolvedPath;
};
