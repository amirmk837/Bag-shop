import assert from "node:assert/strict";
import crypto from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { validateUploadedImages } from "../src/middlewares/validateImage.middleware.js";
import { handleUploadError } from "../src/middlewares/uploadError.middleware.js";

const uploadDirectory = path.resolve("public", "uploads", "products");
const bannerUploadDirectory = path.resolve("public", "uploads", "banners");

const createUploadedFile = async ({ originalname, mimetype, content, destination = uploadDirectory }) => {
  await mkdir(destination, { recursive: true });
  const filename = `test-${crypto.randomUUID()}-${originalname.replace(/[^A-Za-z0-9._-]/g, "-")}`;
  const filePath = path.join(destination, filename);
  await writeFile(filePath, content);
  return {
    destination,
    filename,
    path: filePath,
    originalname,
    mimetype,
    size: content.length,
  };
};

const removeTestFiles = async (...files) => {
  await Promise.all(files.filter(Boolean).map((file) => rm(file.path, { force: true })));
};

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("accepts a PNG when file signature, MIME type, and extension match", async () => {
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const file = await createUploadedFile({
    originalname: "logo.png",
    mimetype: "image/png",
    content: pngHeader,
  });
  const req = { file };
  const res = createResponse();
  let nextCalled = false;

  try {
    await validateUploadedImages(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(await readFile(file.path), pngHeader);
  } finally {
    await removeTestFiles(file);
  }
});

test("rejects a fake PNG and removes the rejected upload", async () => {
  const file = await createUploadedFile({
    originalname: "fake.png",
    mimetype: "image/png",
    content: Buffer.from("<script>alert(1)</script>"),
  });
  const req = { file };
  const res = createResponse();
  let nextCalled = false;

  await validateUploadedImages(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  await assert.rejects(readFile(file.path), { code: "ENOENT" });
});

test("rejects active SVG content and removes the rejected upload", async () => {
  const file = await createUploadedFile({
    originalname: "active.svg",
    mimetype: "image/svg+xml",
    content: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
    ),
  });
  const req = { file };
  const res = createResponse();
  let nextCalled = false;

  await validateUploadedImages(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /محتوای فعال/);
  await assert.rejects(readFile(file.path), { code: "ENOENT" });
});

test("rejects unquoted external SVG references and removes the rejected upload", async () => {
  const file = await createUploadedFile({
    originalname: "external.svg",
    mimetype: "image/svg+xml",
    content: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><a href=https://attacker.example/payload><rect width="10" height="10"/></a></svg>',
    ),
  });
  const req = { file };
  const res = createResponse();
  let nextCalled = false;

  await validateUploadedImages(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /محتوای فعال یا منبع خارجی/);
  await assert.rejects(readFile(file.path), { code: "ENOENT" });
});

test("cleans up partially uploaded banner files after a Multer limit error", async () => {
  const [desktopFile, mobileFile] = await Promise.all([
    createUploadedFile({
      originalname: "desktop.webp",
      mimetype: "image/webp",
      content: Buffer.from("partial desktop"),
      destination: bannerUploadDirectory,
    }),
    createUploadedFile({
      originalname: "mobile.webp",
      mimetype: "image/webp",
      content: Buffer.from("partial mobile"),
      destination: bannerUploadDirectory,
    }),
  ]);

  const req = {
    files: {
      desktopImage: [desktopFile],
      mobileImage: [mobileFile],
    },
  };
  const res = createResponse();
  let nextCalled = false;

  await handleUploadError(
    { name: "MulterError", code: "LIMIT_FILE_SIZE" },
    req,
    res,
    () => {
      nextCalled = true;
    },
  );

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /۵ مگابایت/);
  await Promise.all([
    assert.rejects(readFile(desktopFile.path), { code: "ENOENT" }),
    assert.rejects(readFile(mobileFile.path), { code: "ENOENT" }),
  ]);
});
