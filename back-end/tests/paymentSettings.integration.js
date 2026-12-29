import assert from "node:assert/strict";
import test from "node:test";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";
test("PostgreSQL payment settings can be saved, masked, revealed with audit, and explicitly cleared", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname), "Refusing remote database.");
  assert.equal(databaseUrl.pathname, "/persoona_test", "Restricted to disposable persoona_test.");

  process.env.PAYMENT_SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  const [{ default: prisma }, settingsService] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/services/paymentSettings.service.js"),
  ]);
  const original = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
  const suffix = `${process.pid}-${Date.now()}`;
  let admin;

  try {
    admin = await prisma.user.create({
      data: { username: `ci-payment-settings-${suffix}`, passwordHash: "ci-only-not-a-real-password", role: "ADMIN" },
      select: { id: true },
    });

    // A legacy plaintext setting is transparently re-encrypted after the server key is provisioned.
    await prisma.paymentSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1, provider: "ZARINPAL", merchantId: "12345678-1234-1234-1234-123456789abc",
        environment: "SANDBOX", callbackUrl: "https://staging.example.test/api/payments/callback",
        isEnabled: false,
      },
      update: {
        provider: "ZARINPAL", merchantId: "12345678-1234-1234-1234-123456789abc",
        merchantIdCiphertext: null, environment: "SANDBOX",
        callbackUrl: "https://staging.example.test/api/payments/callback", isEnabled: false,
      },
    });
    const migratedLegacy = await settingsService.getPaymentSettings();
    assert.equal(migratedLegacy.merchantId, "12345678-1234-1234-1234-123456789abc");
    const migratedLegacyRow = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
    assert.equal(migratedLegacyRow.merchantId, null);
    assert.ok(migratedLegacyRow.merchantIdCiphertext);

    await assert.rejects(
      settingsService.updatePaymentSettings({ unsupportedProtocolField: "not-allowed" }, admin.id),
      (error) => error?.status === 400,
    );

    await settingsService.updatePaymentSettings({
      merchantId: "12345678-1234-1234-1234-123456789abc",
      callbackUrl: "https://staging.example.test/api/payments/callback",
      environment: "SANDBOX",
    }, admin.id);

    const stored = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
    assert.equal(stored.merchantId, null, "New merchant identifiers must not be stored in plaintext.");
    assert.ok(stored.merchantIdCiphertext);
    assert.notEqual(stored.merchantIdCiphertext, "12345678-1234-1234-1234-123456789abc");

    const safeView = await settingsService.getAdminPaymentSettings();
    assert.equal(safeView.hasMerchantId, true);
    assert.equal(safeView.merchantIdMasked, "1234••••••••9abc");
    assert.equal("merchantId" in safeView, false);
    assert.deepEqual(await settingsService.getPublicPaymentAvailability(), {
      zarinpalAvailable: false,
      environment: null,
    });

    const revealed = await settingsService.revealPaymentMerchantId(admin.id);
    assert.equal(revealed, "12345678-1234-1234-1234-123456789abc");

    await settingsService.updatePaymentSettings({ isEnabled: true }, admin.id);
    const enabledView = await settingsService.getAdminPaymentSettings();
    assert.equal(enabledView.isEnabled, true);
    assert.equal(enabledView.status, "READY");
    assert.deepEqual(await settingsService.getPublicPaymentAvailability(), {
      zarinpalAvailable: true,
      environment: "SANDBOX",
    });

    await settingsService.updatePaymentSettings({
      clearMerchantId: true,
      confirmation: "DELETE MERCHANT ID",
    }, admin.id);
    const cleared = await prisma.paymentSettings.findUnique({ where: { id: 1 } });
    assert.equal(cleared.merchantId, null);
    assert.equal(cleared.merchantIdCiphertext, null);
    assert.equal(cleared.isEnabled, false);

    await settingsService.updatePaymentSettings({
      merchantId: "12345678-1234-1234-1234-123456789abc",
      callbackUrl: "https://api.persoona.ir/api/payments/callback",
      environment: "PRODUCTION",
    }, admin.id);
    const productionBlocked = await settingsService.getAdminPaymentSettings();
    assert.equal(productionBlocked.environment, "PRODUCTION");
    assert.equal(productionBlocked.isEnabled, false);
    assert.equal(productionBlocked.status, "BLOCKED_BY_SERVER_POLICY");
    assert.deepEqual(await settingsService.getPublicPaymentAvailability(), {
      zarinpalAvailable: false,
      environment: null,
    });
    await assert.rejects(
      settingsService.updatePaymentSettings({ isEnabled: true }, admin.id),
      (error) => error?.status === 403,
      "Production may be configured but must not be enabled without the server-side live gate.",
    );

    const auditCount = await prisma.adminAuditLog.count({
      where: {
        adminId: admin.id,
        action: { in: ["PAYMENT_SETTINGS_UPDATED", "PAYMENT_SETTINGS_SECRET_REVEALED"] },
      },
    });
    assert.equal(auditCount, 5, "Updates and explicit secret reveal must be audited without storing the secret.");
  } finally {
    if (admin) {
      await prisma.adminAuditLog.deleteMany({ where: { adminId: admin.id } });
      await prisma.user.delete({ where: { id: admin.id } });
    }
    if (original) {
      await prisma.paymentSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1, provider: original.provider, merchantId: original.merchantId,
          merchantIdCiphertext: original.merchantIdCiphertext, environment: original.environment,
          callbackUrl: original.callbackUrl, isEnabled: original.isEnabled,
        },
        update: {
          provider: original.provider, merchantId: original.merchantId,
          merchantIdCiphertext: original.merchantIdCiphertext, environment: original.environment,
          callbackUrl: original.callbackUrl, isEnabled: original.isEnabled,
        },
      });
    } else {
      await prisma.paymentSettings.deleteMany({ where: { id: 1 } });
    }
    await prisma.$disconnect();
  }
});
