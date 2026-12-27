import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import {
  resolveGeneratedUploadPath,
  resolveNamedUploadPath,
  resolveUploadedFilePath,
} from "../src/utils/uploadPathSafety.js";

const productsDirectory = path.resolve("public", "uploads", "products");
const footerTrustDirectory = path.resolve("public", "uploads", "footer-trust");
const bannersDirectory = path.resolve("public", "uploads", "banners");
const siteDirectory = path.resolve("public", "uploads", "site");

test("accepts a Multer file whose destination, filename and path agree", () => {
  const file = {
    destination: productsDirectory,
    filename: "a1b2c3.webp",
    path: path.join(productsDirectory, "a1b2c3.webp"),
  };

  assert.equal(resolveUploadedFilePath(file), file.path);
});

test("rejects a path outside the configured product upload directory", () => {
  const file = {
    destination: productsDirectory,
    filename: "safe.webp",
    path: path.resolve(productsDirectory, "..", "private", "safe.webp"),
  };

  assert.throws(() => resolveUploadedFilePath(file), /does not match|outside/);
});

test("rejects traversal and separator characters in uploaded filenames", () => {
  for (const filename of ["../private.webp", "..", "nested/file.webp", "nested\\file.webp"]) {
    const file = {
      destination: productsDirectory,
      filename,
      path: path.resolve(productsDirectory, filename),
    };

    assert.throws(() => resolveUploadedFilePath(file), /filename is invalid/);
  }
});

test("accepts the configured banner and site upload directories", () => {
  for (const directory of [bannersDirectory, siteDirectory]) {
    const file = {
      destination: directory,
      filename: "site-image.webp",
      path: path.join(directory, "site-image.webp"),
    };

    assert.equal(resolveUploadedFilePath(file), file.path);
  }
});

test("rejects a destination that is not one of the fixed upload directories", () => {
  const file = {
    destination: path.resolve("private_uploads"),
    filename: "safe.webp",
    path: path.resolve("private_uploads", "safe.webp"),
  };

  assert.throws(() => resolveUploadedFilePath(file), /outside the allowed locations/);
});

test("derives conversion targets only inside the same approved directory", () => {
  const file = {
    destination: productsDirectory,
    filename: "a1b2c3.jpg",
    path: path.join(productsDirectory, "a1b2c3.jpg"),
  };

  assert.equal(
    resolveGeneratedUploadPath(file, ".optimized.webp"),
    path.join(productsDirectory, "a1b2c3.optimized.webp"),
  );
  assert.equal(
    resolveGeneratedUploadPath(file, ".webp"),
    path.join(productsDirectory, "a1b2c3.webp"),
  );
});

test("rejects unsafe conversion suffixes", () => {
  const file = {
    destination: productsDirectory,
    filename: "a1b2c3.jpg",
    path: path.join(productsDirectory, "a1b2c3.jpg"),
  };

  assert.throws(() => resolveGeneratedUploadPath(file, "../escape.webp"), /suffix is invalid/);
});

test("stored footer badge paths accept only a single safe filename", () => {
  assert.equal(
    resolveNamedUploadPath("footerTrust", "trust-123.webp"),
    path.join(footerTrustDirectory, "trust-123.webp"),
  );
  assert.throws(
    () => resolveNamedUploadPath("footerTrust", "../private.webp"),
    /filename is invalid/,
  );
});
