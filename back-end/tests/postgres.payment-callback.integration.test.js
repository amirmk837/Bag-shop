import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { commitVerifiedPayment } from "../src/services/paymentCallback.persistence.js";
import { createPaymentCallbackService } from "../src/services/paymentCallback.service.js";

const connectionString = process.env.TEST_DATABASE_URL;
const integrationTest = connectionString ? test : test.skip;

integrationTest("verified payment persistence is atomic and idempotent under concurrent callbacks", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const authority = `it_${randomUUID()}`;
  const referenceId = `ref_${randomUUID()}`;
  let orderId;
  let paymentId;

  const finalizeWithRetry = async (initialPayment) => {
    for (let attempt = 1; attempt <= 12; attempt++) {
      try {
        return await prisma.$transaction(async (tx) => {
          const currentPayment = await tx.payment.findUnique({
            where: { id: initialPayment.id },
            include: { order: { select: { status: true } } },
          });
          return commitVerifiedPayment(tx, {
            initialPayment,
            currentPayment,
            referenceId,
          });
        }, { isolationLevel: "Serializable" });
      } catch (error) {
        if (error?.code === "P2034" && attempt < 12) {
          await new Promise((resolve) => setTimeout(resolve, 10 * attempt));
          continue;
        }
        throw error;
      }
    }
  };

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 125000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 1250000,
        authority,
        merchantIdSnapshot: "integration-merchant",
      },
      select: {
        id: true, orderId: true, status: true, amountRial: true,
        authority: true, refId: true, merchantIdSnapshot: true,
      },
    });
    paymentId = payment.id;

    const results = await Promise.all(
      Array.from({ length: 8 }, () => finalizeWithRetry(payment)),
    );

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({ where: { eventKey: `payment:${paymentId}:paid` } }),
    ]);

    assert.ok(results.every((result) => result.status === "success"));
    assert.equal(storedPayment.status, "PAID");
    assert.equal(storedPayment.refId, referenceId);
    assert.ok(storedPayment.verifiedAt instanceof Date);
    assert.equal(storedOrder.status, "PAID");
    assert.equal(notificationCount, 1);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("verification snapshot mismatch leaves payment and order untouched", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let orderId;
  let paymentId;

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 99000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 990000,
        authority: `snapshot_${randomUUID()}`,
        merchantIdSnapshot: "original-merchant",
      },
      select: {
        id: true, orderId: true, status: true, amountRial: true,
        authority: true, refId: true, merchantIdSnapshot: true,
      },
    });
    paymentId = payment.id;

    const changedSnapshot = {
      ...payment,
      merchantIdSnapshot: "unexpected-merchant",
      order: { status: "PENDING" },
    };

    await assert.rejects(
      prisma.$transaction((tx) =>
        commitVerifiedPayment(tx, {
          initialPayment: payment,
          currentPayment: changedSnapshot,
          referenceId: "must-not-commit",
        }),
      ),
      (error) => error.status === 409,
    );

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({ where: { paymentId } }),
    ]);

    assert.equal(storedPayment.status, "REQUESTED");
    assert.equal(storedOrder.status, "PENDING");
    assert.equal(notificationCount, 0, "the persistence helper must not create callback alerts without callback context");
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("real callback handler verifies with gateway adapter and commits payment exactly once", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const authority = `handler_${randomUUID()}`;
  const referenceId = `handler_ref_${randomUUID()}`;
  let orderId;
  let paymentId;
  let verifyCalls = 0;

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 45000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 450000,
        authority,
        merchantIdSnapshot: "integration-handler-merchant",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const callback = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async ({ merchantId, amountRial, authority: verifiedAuthority }) => {
        verifyCalls += 1;
        assert.equal(merchantId, "integration-handler-merchant");
        assert.equal(amountRial, 450000);
        assert.equal(verifiedAuthority, authority);
        return { code: 100, refId: referenceId };
      },
    });

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        callback.handleZarinpalCallback({ authority, callbackStatus: "OK" }),
      ),
    );

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({ where: { eventKey: `payment:${paymentId}:paid` } }),
    ]);

    assert.equal(verifyCalls, 4);
    assert.ok(results.every((result) => result.status === "success"));
    assert.equal(storedPayment.status, "PAID");
    assert.equal(storedPayment.refId, referenceId);
    assert.equal(storedOrder.status, "PAID");
    assert.equal(notificationCount, 1);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("non-success browser redirect records one rejection event without mutating payment or stock state", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const authority = `reject_${randomUUID()}`;
  let orderId;
  let paymentId;

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 31000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;
    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 310000,
        authority,
        merchantIdSnapshot: "integration-reject-merchant",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const callback = createPaymentCallbackService({ prismaClient: prisma });
    await assert.rejects(
      callback.handleZarinpalCallback({ authority, callbackStatus: "NOK" }),
      (error) => error.status === 409,
    );

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({
        where: { eventKey: `payment:${paymentId}:callback-rejected:NOK` },
      }),
    ]);
    assert.equal(storedPayment.status, "REQUESTED");
    assert.equal(storedOrder.status, "PENDING");
    assert.equal(notificationCount, 1);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});

integrationTest("uncertain gateway verification preserves requested payment for reconciliation", async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const authority = `uncertain_${randomUUID()}`;
  let orderId;
  let paymentId;

  try {
    const order = await prisma.order.create({
      data: { totalAmount: 27000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;
    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 270000,
        authority,
        merchantIdSnapshot: "integration-uncertain-merchant",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const callback = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async () => ({ code: 999, refId: null }),
    });
    await assert.rejects(
      callback.handleZarinpalCallback({ authority, callbackStatus: "OK" }),
      (error) => error.status === 409,
    );

    const [storedPayment, storedOrder, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminNotification.count({ where: { paymentId } }),
    ]);
    assert.equal(storedPayment.status, "REQUESTED");
    assert.equal(storedOrder.status, "PENDING");
    assert.equal(notificationCount, 1, "unconfirmed gateway verification must notify admins");
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("admin cancellation cannot release inventory while a verified payment callback is in flight", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { updateAdminOrderStatus } = await import("../src/services/adminOrder.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const authority = `race_${randomUUID()}`;
  const referenceId = `race_ref_${randomUUID()}`;
  let orderId;
  let paymentId;
  let productId;
  let adminId;
  let releaseVerification;
  let callbackPromise;

  const verificationGate = new Promise((resolve) => {
    releaseVerification = resolve;
  });
  let markVerificationStarted;
  const verificationStarted = new Promise((resolve) => {
    markVerificationStarted = resolve;
  });

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_admin_${randomUUID().slice(0, 12)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-RACE-${randomUUID().slice(0, 8)}`,
        title: "callback cancellation race fixture",
        brand: "Persoona Test",
        count: 1,
        price: 45000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 45000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-RACE-ITEM-${randomUUID().slice(0, 8)}`,
            title: "callback cancellation race fixture",
            unitPrice: 45000n,
            quantity: 1,
            subtotal: 45000n,
          }],
        },
      },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "REQUESTED",
        amountRial: 450000,
        authority,
        merchantIdSnapshot: "integration-race-merchant",
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const callback = createPaymentCallbackService({
      prismaClient: prisma,
      verifyPayment: async () => {
        markVerificationStarted();
        await verificationGate;
        return { code: 100, refId: referenceId };
      },
    });

    callbackPromise = callback.handleZarinpalCallback({
      authority,
      callbackStatus: "OK",
    });
    await verificationStarted;

    await assert.rejects(
      updateAdminOrderStatus(orderId, "CANCELLED", adminId),
      (error) => error.status === 409,
    );

    releaseVerification();
    const callbackResult = await callbackPromise;
    assert.equal(callbackResult.status, "success");

    const [storedOrder, storedPayment, storedProduct, notificationCount] =
      await Promise.all([
        prisma.order.findUnique({ where: { id: orderId } }),
        prisma.payment.findUnique({ where: { id: paymentId } }),
        prisma.product.findUnique({ where: { id: productId } }),
        prisma.adminNotification.count({
          where: { eventKey: `payment:${paymentId}:paid` },
        }),
      ]);

    assert.equal(storedOrder.status, "PAID");
    assert.equal(storedOrder.stockReleasedAt, null);
    assert.equal(storedPayment.status, "PAID");
    assert.equal(storedPayment.refId, referenceId);
    assert.equal(storedProduct.count, 1);
    assert.equal(notificationCount, 1);
  } finally {
    releaseVerification?.();
    if (callbackPromise) await callbackPromise.catch(() => {});
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("admin archive and restore atomically release and re-reserve inventory with audit history", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { archiveAdminOrder, restoreAdminOrder } = await import("../src/services/orderLifecycle.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let productId;
  let orderId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_archive_admin_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-ARCHIVE-${randomUUID().slice(0, 8)}`,
        title: "archive restore stock fixture",
        brand: "Persoona Test",
        count: 0,
        price: 25000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 25000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-ARCHIVE-ITEM-${randomUUID().slice(0, 8)}`,
            title: "archive restore stock fixture",
            unitPrice: 25000n,
            quantity: 1,
            subtotal: 25000n,
          }],
        },
      },
      select: { id: true },
    });
    orderId = order.id;

    const archived = await archiveAdminOrder(
      orderId,
      { reason: "integration archive lifecycle test", returnStock: true },
      adminId,
    );
    assert.ok(archived.archivedAt instanceof Date);
    assert.ok(archived.stockReleasedAt instanceof Date);
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 1);

    const restored = await restoreAdminOrder(orderId, adminId);
    assert.equal(restored.archivedAt, null);
    assert.equal(restored.stockReleasedAt, null);
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 0);

    const auditCount = await prisma.adminAuditLog.count({
      where: { orderId, action: { in: ["ORDER_ARCHIVED", "ORDER_RESTORED"] } },
    });
    assert.equal(auditCount, 2);
  } finally {
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("physical return restores shipped inventory exactly once and records audit history", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { updateAdminOrderItemInventoryReturn } = await import("../src/services/orderLifecycle.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let productId;
  let orderId;
  let itemId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_return_admin_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-RETURN-${randomUUID().slice(0, 8)}`,
        title: "physical return inventory fixture",
        brand: "Persoona Test",
        count: 0,
        price: 37000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 37000n,
        status: "SHIPPED",
        items: {
          create: [{
            productId,
            productCode: `IT-RETURN-ITEM-${randomUUID().slice(0, 8)}`,
            title: "physical return inventory fixture",
            unitPrice: 37000n,
            quantity: 1,
            subtotal: 37000n,
          }],
        },
      },
      include: { items: { select: { id: true } } },
    });
    orderId = order.id;
    itemId = order.items[0].id;

    await assert.rejects(
      updateAdminOrderItemInventoryReturn(
        orderId,
        itemId,
        { received: false, saleable: true, reason: "not physically received" },
        adminId,
      ),
      (error) => error.status === 400,
    );

    const returned = await updateAdminOrderItemInventoryReturn(
      orderId,
      itemId,
      { received: true, saleable: true },
      adminId,
    );
    assert.equal(returned.items[0].inventoryReturnStatus, "RETURNED");
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 1);

    await assert.rejects(
      updateAdminOrderItemInventoryReturn(
        orderId,
        itemId,
        { received: true, saleable: true },
        adminId,
      ),
      (error) => error.status === 409,
    );

    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 1);
    assert.equal(
      await prisma.adminAuditLog.count({
        where: { orderId, action: "ORDER_INVENTORY_RETURNED", targetId: itemId },
      }),
      1,
    );
  } finally {
    if (orderId) {
      await prisma.inventoryReturnIssue.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("inventory return review resolves after quality approval and never stocks rejected goods", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { updateAdminOrderItemInventoryReturn } = await import("../src/services/orderLifecycle.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let productId;
  let orderId;
  let itemId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_quality_admin_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-QUALITY-${randomUUID().slice(0, 8)}`,
        title: "return quality review fixture",
        brand: "Persoona Test",
        count: 0,
        price: 52000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 52000n,
        status: "DELIVERED",
        items: {
          create: [{
            productId,
            productCode: `IT-QUALITY-ITEM-${randomUUID().slice(0, 8)}`,
            title: "return quality review fixture",
            unitPrice: 52000n,
            quantity: 1,
            subtotal: 52000n,
          }],
        },
      },
      include: { items: { select: { id: true } } },
    });
    orderId = order.id;
    itemId = order.items[0].id;

    const flagged = await updateAdminOrderItemInventoryReturn(
      orderId,
      itemId,
      { received: true, saleable: false, reason: "packaging damaged during return" },
      adminId,
    );
    assert.equal(flagged.items[0].inventoryReturnStatus, "NEEDS_REVIEW");
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 0);

    const issue = await prisma.inventoryReturnIssue.findFirst({
      where: { orderId, orderItemId: itemId, status: "OPEN" },
    });
    assert.ok(issue);

    const approved = await updateAdminOrderItemInventoryReturn(
      orderId,
      itemId,
      { received: true, saleable: true },
      adminId,
    );
    assert.equal(approved.items[0].inventoryReturnStatus, "RETURNED");
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 1);
    assert.equal(
      await prisma.inventoryReturnIssue.count({ where: { id: issue.id, status: "RESOLVED" } }),
      1,
    );
    assert.equal(
      await prisma.adminAuditLog.count({
        where: {
          orderId,
          action: { in: ["ORDER_INVENTORY_RETURN_ISSUE_CREATED", "ORDER_INVENTORY_RETURN_ISSUE_RESOLVED", "ORDER_INVENTORY_RETURNED"] },
        },
      }),
      3,
    );
  } finally {
    if (orderId) {
      await prisma.inventoryReturnIssue.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("admin expires only an old unsent payment and releases reserved stock exactly once", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { expireUnsentPayment } = await import("../src/services/adminOrder.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let productId;
  let orderId;
  let paymentId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_expire_admin_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-EXPIRE-${randomUUID().slice(0, 8)}`,
        title: "unsent payment expiry fixture",
        brand: "Persoona Test",
        count: 0,
        price: 64000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 64000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-EXPIRE-ITEM-${randomUUID().slice(0, 8)}`,
            title: "unsent payment expiry fixture",
            unitPrice: 64000n,
            quantity: 1,
            subtotal: 64000n,
          }],
        },
      },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "CREATED",
        amountRial: 640000,
        authority: null,
        merchantIdSnapshot: "integration-expiry-merchant",
        createdAt: new Date(Date.now() - 20 * 60 * 1000),
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const result = await expireUnsentPayment(paymentId, adminId);
    assert.deepEqual(result, { paymentId, orderId, status: "FAILED" });

    const [storedPayment, storedOrder, storedProduct, auditCount, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.product.findUnique({ where: { id: productId } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "PAYMENT_EXPIRED_UNSENT", targetId: paymentId } }),
      prisma.adminNotification.count({ where: { eventKey: `payment:${paymentId}:expired-unsent` } }),
    ]);

    assert.equal(storedPayment.status, "FAILED");
    assert.equal(storedOrder.status, "CANCELLED");
    assert.ok(storedOrder.stockReleasedAt instanceof Date);
    assert.equal(storedProduct.count, 1);
    assert.equal(auditCount, 1);
    assert.equal(notificationCount, 1);

    await assert.rejects(
      expireUnsentPayment(paymentId, adminId),
      (error) => error.status === 409,
    );
    assert.equal((await prisma.product.findUnique({ where: { id: productId } })).count, 1);
    assert.equal(await prisma.adminAuditLog.count({ where: { orderId, action: "PAYMENT_EXPIRED_UNSENT" } }), 1);
    assert.equal(await prisma.adminNotification.count({ where: { eventKey: `payment:${paymentId}:expired-unsent` } }), 1);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("admin cannot expire a payment after a gateway authority has been issued", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { expireUnsentPayment } = await import("../src/services/adminOrder.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let orderId;
  let paymentId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_authority_admin_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const order = await prisma.order.create({
      data: { totalAmount: 71000n, status: "PENDING" },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "CREATED",
        amountRial: 710000,
        authority: `issued_${randomUUID()}`,
        merchantIdSnapshot: "integration-issued-authority-merchant",
        createdAt: new Date(Date.now() - 30 * 60 * 1000),
      },
      select: { id: true },
    });
    paymentId = payment.id;

    await assert.rejects(
      expireUnsentPayment(paymentId, adminId),
      (error) => error.status === 409,
    );

    const [storedPayment, storedOrder, auditCount, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "PAYMENT_EXPIRED_UNSENT" } }),
      prisma.adminNotification.count({ where: { paymentId, type: "PAYMENT_FAILED" } }),
    ]);

    assert.equal(storedPayment.status, "CREATED");
    assert.equal(storedOrder.status, "PENDING");
    assert.equal(auditCount, 0);
    assert.equal(notificationCount, 0);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    await prisma.$disconnect();
  }
});


integrationTest("concurrent admin expiry requests release reserved stock and emit events only once", async () => {
  process.env.DATABASE_URL ||= connectionString;
  process.env.JWT_SECRET ||= "integration-test-only-secret-at-least-32-characters";
  process.env.FRONTEND_ORIGINS ||= "http://localhost:5173";
  const { expireUnsentPayment } = await import("../src/services/adminOrder.service.js");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let adminId;
  let productId;
  let orderId;
  let paymentId;

  try {
    const admin = await prisma.user.create({
      data: {
        username: `it_expiry_race_${randomUUID().slice(0, 10)}`,
        passwordHash: "integration-test-only",
        role: "ADMIN",
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        productCode: `IT-EXPIRY-RACE-${randomUUID().slice(0, 8)}`,
        title: "concurrent unsent expiry fixture",
        brand: "Persoona Test",
        count: 0,
        price: 83000n,
        images: [],
      },
      select: { id: true },
    });
    productId = product.id;

    const order = await prisma.order.create({
      data: {
        totalAmount: 83000n,
        status: "PENDING",
        items: {
          create: [{
            productId,
            productCode: `IT-EXPIRY-RACE-ITEM-${randomUUID().slice(0, 8)}`,
            title: "concurrent unsent expiry fixture",
            unitPrice: 83000n,
            quantity: 1,
            subtotal: 83000n,
          }],
        },
      },
      select: { id: true },
    });
    orderId = order.id;

    const payment = await prisma.payment.create({
      data: {
        orderId,
        provider: "ZARINPAL",
        status: "CREATED",
        amountRial: 830000,
        authority: null,
        merchantIdSnapshot: "integration-expiry-race-merchant",
        createdAt: new Date(Date.now() - 25 * 60 * 1000),
      },
      select: { id: true },
    });
    paymentId = payment.id;

    const outcomes = await Promise.allSettled([
      expireUnsentPayment(paymentId, adminId),
      expireUnsentPayment(paymentId, adminId),
    ]);
    assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(outcomes.filter((result) => result.status === "rejected").length, 1);
    const rejected = outcomes.find((result) => result.status === "rejected");
    assert.equal(rejected.reason.status, 409);

    const [storedPayment, storedOrder, storedProduct, auditCount, notificationCount] = await Promise.all([
      prisma.payment.findUnique({ where: { id: paymentId } }),
      prisma.order.findUnique({ where: { id: orderId } }),
      prisma.product.findUnique({ where: { id: productId } }),
      prisma.adminAuditLog.count({ where: { orderId, action: "PAYMENT_EXPIRED_UNSENT", targetId: paymentId } }),
      prisma.adminNotification.count({ where: { eventKey: `payment:${paymentId}:expired-unsent` } }),
    ]);

    assert.equal(storedPayment.status, "FAILED");
    assert.equal(storedOrder.status, "CANCELLED");
    assert.ok(storedOrder.stockReleasedAt instanceof Date);
    assert.equal(storedProduct.count, 1);
    assert.equal(auditCount, 1);
    assert.equal(notificationCount, 1);
  } finally {
    if (paymentId) {
      await prisma.adminNotification.deleteMany({ where: { paymentId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { id: paymentId } }).catch(() => {});
    }
    if (orderId) {
      await prisma.adminAuditLog.deleteMany({ where: { orderId } }).catch(() => {});
      await prisma.order.deleteMany({ where: { id: orderId } }).catch(() => {});
    }
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } }).catch(() => {});
    if (productId) await prisma.product.deleteMany({ where: { id: productId } }).catch(() => {});
    await prisma.$disconnect();
  }
});
