import assert from "node:assert/strict";
import express from "express";
import test from "node:test";
import { rateLimit } from "express-rate-limit";

test("the mounted express-rate-limit middleware protects every API route in its mount", async () => {
  const app = express();
  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: 1,
      standardHeaders: "draft-6",
      legacyHeaders: false,
      message: { success: false, message: "rate limited" },
    }),
  );
  app.get("/api/first", (_req, res) => res.json({ route: "first" }));
  app.get("/api/second", (_req, res) => res.json({ route: "second" }));

  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    instance.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise((resolve) => server.close(resolve));
    throw new Error("Test HTTP server did not bind to a TCP port");
  }

  try {
    const first = await fetch(`http://127.0.0.1:${address.port}/api/first`);
    const second = await fetch(`http://127.0.0.1:${address.port}/api/second`);

    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get("retry-after")) >= 1);
    assert.deepEqual(await second.json(), {
      success: false,
      message: "rate limited",
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections?.();
    });
  }
});
