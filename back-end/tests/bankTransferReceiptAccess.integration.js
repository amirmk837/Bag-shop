import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("bank-transfer receipt HTTP endpoint enforces authentication and customer ownership", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing to run integration tests against a remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Integration tests are restricted to the disposable persoona_test database.");

  const [{ default: prisma }, { default: app }, { createAuthToken }, { privateReceiptDirectory }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/app.js"),
    import("../src/utils/jwtTokens.js"),
    import("../src/services/bankTransfer.service.js"),
  ]);

  const suffix = `${process.pid}-${Date.now()}-${crypto.randomUUID()}`;
  const ownerUsername = `ci-receipt-owner-${suffix}`;
  const otherUsername = `ci-receipt-other-${suffix}`;
  const storageKey = `${crypto.randomUUID()}.jpg`;
  const receiptPath = `${privateReceiptDirectory}/${storageKey}`;
  const receiptBytes = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]);
  let ownerId;
  let otherId;
  let restrictedAdminId;
  let permittedAdminId;
  let orderId;
  let paymentId;
  let submissionId;
  let httpServer;

  try {
    const [owner, other, restrictedAdmin, permittedAdmin] = await Promise.all([
      prisma.user.create({ data: { username: ownerUsername, passwordHash: "ci-only-not-a-real-password", role: "USER" }, select: { id: true, username: true, role: true, tokenVersion: true } }),
      prisma.user.create({ data: { username: otherUsername, passwordHash: "ci-only-not-a-real-password", role: "USER" }, select: { id: true, username: true, role: true, tokenVersion: true } }),
      prisma.user.create({ data: { username: `ci-receipt-no-permission-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN_STAFF", permissions: [] }, select: { id: true, username: true, role: true, tokenVersion: true } }),
      prisma.user.create({ data: { username: `ci-receipt-permitted-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN_STAFF", permissions: ["RECONCILE_PAYMENTS"] }, select: { id: true, username: true, role: true, tokenVersion: true } }),
    ]);
    ownerId = owner.id;
    otherId = other.id;
    restrictedAdminId = restrictedAdmin.id;
    permittedAdminId = permittedAdmin.id;

    const order = await prisma.order.create({
      data: { userId: ownerId, status: "PENDING", totalAmount: 125000n, shippingCost: 0n },
      select: { id: true },
    });
    orderId = order.id;
    const payment = await prisma.payment.create({
      data: { orderId, provider: "BANK_TRANSFER", status: "UNDER_REVIEW", amountRial: 1250000 },
      select: { id: true },
    });
    paymentId = payment.id;
    const submission = await prisma.bankTransferSubmission.create({
      data: {
        paymentId,
        bankNameSnapshot: "CI Bank",
        accountHolderSnapshot: "Persoona CI",
        cardNumberSnapshot: "6037990000000000",
        receiptStorageKey: storageKey,
        receiptMimeType: "image/jpeg",
        receiptSize: receiptBytes.length,
        receiptSha256: crypto.createHash("sha256").update(receiptBytes).digest("hex"),
      },
      select: { id: true },
    });
    submissionId = submission.id;

    await fs.mkdir(privateReceiptDirectory, { recursive: true, mode: 0o700 });
    await fs.writeFile(receiptPath, receiptBytes, { mode: 0o600, flag: "wx" });
    httpServer = createServer(app);
    await new Promise((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const endpoint = `http://127.0.0.1:${httpServer.address().port}/api/bank-transfers/payments/${paymentId}/receipt`;

    const unauthenticated = await fetch(endpoint);
    assert.equal(unauthenticated.status, 401, "Receipt bytes must never be served without an authenticated session.");

    const ownerToken = createAuthToken(owner);
    const ownerResponse = await fetch(endpoint, { headers: { Cookie: `auth_token=${encodeURIComponent(ownerToken)}` } });
    assert.equal(ownerResponse.status, 200, "The payment owner must be able to retrieve their submitted receipt.");
    assert.match(ownerResponse.headers.get("cache-control") || "", /no-store/);
    assert.equal(ownerResponse.headers.get("x-content-type-options"), "nosniff");
    assert.match(ownerResponse.headers.get("content-type") || "", /image\/jpeg/);
    assert.deepEqual(Buffer.from(await ownerResponse.arrayBuffer()), receiptBytes);

    const otherToken = createAuthToken({ ...owner, id: otherId, username: otherUsername });
    const otherResponse = await fetch(endpoint, { headers: { Cookie: `auth_token=${encodeURIComponent(otherToken)}` } });
    assert.equal(otherResponse.status, 404, "A different customer must not learn whether another customer's receipt exists.");

    const malformedTokenResponse = await fetch(endpoint, { headers: { Cookie: "auth_token=not-a-valid-token" } });
    assert.equal(malformedTokenResponse.status, 401);

    const adminEndpoint = `${new URL(endpoint).origin}/api/admin/bank-transfers/receipts/${submissionId}`;
    const customerAdminResponse = await fetch(adminEndpoint, { headers: { Cookie: `auth_token=${encodeURIComponent(ownerToken)}` } });
    assert.equal(customerAdminResponse.status, 403, "Customers must not access the administrative receipt endpoint.");

    const restrictedAdmin = { id: restrictedAdminId, username: `ci-receipt-no-permission-${suffix}`, role: "ADMIN_STAFF", tokenVersion: 0 };
    const restrictedAdminResponse = await fetch(adminEndpoint, { headers: { Cookie: `auth_token=${encodeURIComponent(createAuthToken(restrictedAdmin))}` } });
    assert.equal(restrictedAdminResponse.status, 403, "Staff without RECONCILE_PAYMENTS must not access receipt files.");

    const permittedAdmin = { id: permittedAdminId, username: `ci-receipt-permitted-${suffix}`, role: "ADMIN_STAFF", tokenVersion: 0 };
    const permittedAdminResponse = await fetch(adminEndpoint, { headers: { Cookie: `auth_token=${encodeURIComponent(createAuthToken(permittedAdmin))}` } });
    assert.equal(permittedAdminResponse.status, 200, "Staff with RECONCILE_PAYMENTS must be able to review receipt files.");
    assert.deepEqual(Buffer.from(await permittedAdminResponse.arrayBuffer()), receiptBytes);
  } finally {
    if (httpServer?.listening) await new Promise((resolve) => httpServer.close(resolve));
    await fs.unlink(receiptPath).catch(() => {});
    if (submissionId) await prisma.bankTransferSubmission.deleteMany({ where: { id: submissionId } });
    if (paymentId) await prisma.payment.deleteMany({ where: { id: paymentId } });
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } });
    const userIds = [ownerId, otherId, restrictedAdminId, permittedAdminId].filter(Boolean);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
