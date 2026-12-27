import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { receivePrivateBankTransferReceipt } from "../src/middlewares/bankTransferUpload.middleware.js";
import { privateReceiptDirectory } from "../src/services/bankTransfer.service.js";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("private receipt upload enforces MIME signatures, size limits and filesystem permissions over HTTP", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const createdPaths = [];
  const app = express();
  const limitReceiptTestRoute = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: "draft-6",
    legacyHeaders: false,
  });
  app.post("/receipt", limitReceiptTestRoute, receivePrivateBankTransferReceipt, async (req, res) => {
    const file = req.privateReceiptFile;
    createdPaths.push(file.path);
    // Open once, then inspect and read through the same file descriptor. This
    // avoids a stat/read time-of-check-to-time-of-use race on the receipt path.
    const receiptHandle = await fs.open(
      file.path,
      fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0),
    );
    let fileStat;
    let content;
    try {
      [fileStat, content] = await Promise.all([
        receiptHandle.stat(),
        receiptHandle.readFile(),
      ]);
    } finally {
      await receiptHandle.close();
    }
    const directoryStat = await fs.stat(privateReceiptDirectory);
    return res.status(201).json({
      filename: file.filename,
      size: file.size,
      mimeType: file.mimetype,
      fileMode: fileStat.mode & 0o777,
      directoryMode: directoryStat.mode & 0o777,
      contentBase64: content.toString("base64"),
    });
  });
  const server = createServer(app);

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    const endpoint = `http://127.0.0.1:${address.port}/receipt`;

    const validForm = new FormData();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]);
    validForm.append("receipt", new Blob([jpeg], { type: "image/jpeg" }), "user-controlled-name.jpg");
    validForm.append("note", "CI receipt");
    const validResponse = await fetch(endpoint, { method: "POST", body: validForm });
    const valid = await validResponse.json();
    assert.equal(validResponse.status, 201);
    assert.match(valid.filename, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]jpg$/);
    assert.notEqual(valid.filename, "user-controlled-name.jpg");
    assert.equal(valid.size, jpeg.length);
    assert.equal(valid.mimeType, "image/jpeg");
    assert.equal(valid.fileMode, 0o600);
    assert.equal(valid.directoryMode, 0o700);
    assert.equal(valid.contentBase64, Buffer.from(jpeg).toString("base64"));

    const spoofedForm = new FormData();
    spoofedForm.append("receipt", new Blob(["this is not a jpeg"], { type: "image/jpeg" }), "spoof.jpg");
    const spoofedResponse = await fetch(endpoint, { method: "POST", body: spoofedForm });
    assert.equal(spoofedResponse.status, 400, "A claimed image MIME type must not bypass signature validation.");

    const unsupportedForm = new FormData();
    unsupportedForm.append("receipt", new Blob(["%PDF-1.7"], { type: "application/pdf" }), "receipt.pdf");
    const unsupportedResponse = await fetch(endpoint, { method: "POST", body: unsupportedForm });
    assert.equal(unsupportedResponse.status, 400, "Unsupported file types must be rejected before persistence.");

    const emptyForm = new FormData();
    emptyForm.append("note", "no receipt");
    const emptyResponse = await fetch(endpoint, { method: "POST", body: emptyForm });
    assert.equal(emptyResponse.status, 400, "A receipt is mandatory.");

    const oversizedForm = new FormData();
    oversizedForm.append("receipt", new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: "image/jpeg" }), "large.jpg");
    const oversizedResponse = await fetch(endpoint, { method: "POST", body: oversizedForm });
    assert.equal(oversizedResponse.status, 400, "Files larger than 5 MiB must be rejected.");
    const oversizedBody = await oversizedResponse.json();
    assert.match(oversizedBody.message, /۵ مگابایت/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await Promise.all(createdPaths.map((filePath) => fs.unlink(filePath).catch(() => {})));
  }
});
