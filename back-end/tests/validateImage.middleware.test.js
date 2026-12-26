import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateUploadedImages } from "../src/middlewares/validateImage.middleware.js";
import { handleUploadError } from "../src/middlewares/uploadError.middleware.js";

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
  const directory = await mkdtemp(path.join(os.tmpdir(), "bag-upload-"));
  const filePath = path.join(directory, "logo.png");
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await writeFile(filePath, pngHeader);

  const req = {
    file: {
      path: filePath,
      originalname: "logo.png",
      mimetype: "image/png",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  try {
    await validateUploadedImages(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(await readFile(filePath), pngHeader);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects a fake PNG and removes the rejected upload", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bag-upload-"));
  const filePath = path.join(directory, "fake.png");
  await writeFile(filePath, Buffer.from("<script>alert(1)</script>"));

  const req = {
    file: {
      path: filePath,
      originalname: "fake.png",
      mimetype: "image/png",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  try {
    await validateUploadedImages(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("rejects active SVG content and removes the rejected upload", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bag-upload-"));
  const filePath = path.join(directory, "active.svg");
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
  );
  await writeFile(filePath, svg);

  const req = {
    file: {
      path: filePath,
      originalname: "active.svg",
      mimetype: "image/svg+xml",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  try {
    await validateUploadedImages(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /محتوای فعال/);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects unquoted external SVG references and removes the rejected upload", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bag-upload-"));
  const filePath = path.join(directory, "external.svg");
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><a href=https://attacker.example/payload><rect width="10" height="10"/></a></svg>',
  );
  await writeFile(filePath, svg);

  const req = {
    file: {
      path: filePath,
      originalname: "external.svg",
      mimetype: "image/svg+xml",
    },
  };
  const res = createResponse();
  let nextCalled = false;

  try {
    await validateUploadedImages(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /محتوای فعال یا منبع خارجی/);
    await assert.rejects(readFile(filePath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("cleans up partially uploaded banner files after a Multer limit error", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bag-upload-"));
  const firstPath = path.join(directory, "desktop.webp");
  const secondPath = path.join(directory, "mobile.webp");
  await Promise.all([
    writeFile(firstPath, Buffer.from("partial desktop")),
    writeFile(secondPath, Buffer.from("partial mobile")),
  ]);

  const req = {
    files: {
      desktopImage: [{ path: firstPath }],
      mobileImage: [{ path: secondPath }],
    },
  };
  const res = createResponse();
  let nextCalled = false;

  try {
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
      assert.rejects(readFile(firstPath), { code: "ENOENT" }),
      assert.rejects(readFile(secondPath), { code: "ENOENT" }),
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
