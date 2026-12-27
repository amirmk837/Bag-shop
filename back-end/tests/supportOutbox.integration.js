import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer } from "node:http";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

test("customer support tickets and follow-up messages are delivered through the transactional outbox", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname));
  assert.equal(databaseUrl.pathname, "/persoona_test");

  const [{ default: prisma }, { default: app }, { createAuthToken }, { dispatchAdminNotificationOutboxBatch }, { enqueueAdminNotification }] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/app.js"),
    import("../src/utils/jwtTokens.js"),
    import("../src/services/adminNotificationOutbox.service.js"),
    import("../src/services/adminNotification.service.js"),
  ]);

  const suffix = crypto.randomUUID();
  const customerUsername = "ci-support-customer-" + suffix;
  const adminUsername = "ci-support-admin-" + suffix;
  let customerId;
  let adminId;
  let paymentStaffId;
  let orderStaffId;
  let ticketId;
  let httpServer;
  let messageId;

  try {
    const [customer, admin, paymentStaff, orderStaff] = await Promise.all([
      prisma.user.create({
        data: { username: customerUsername, passwordHash: "ci-only-not-a-real-password", role: "USER" },
        select: { id: true, username: true, role: true, tokenVersion: true },
      }),
      prisma.user.create({
        data: { username: adminUsername, passwordHash: "ci-only-not-a-real-password", role: "ADMIN_STAFF", permissions: ["MANAGE_SUPPORT"] },
        select: { id: true, username: true, role: true, tokenVersion: true },
      }),
      prisma.user.create({
        data: { username: "ci-payment-staff-" + suffix, passwordHash: "ci-only-not-a-real-password", role: "ADMIN_STAFF", permissions: ["RECONCILE_PAYMENTS"] },
        select: { id: true, username: true, role: true, tokenVersion: true },
      }),
      prisma.user.create({
        data: { username: "ci-order-staff-" + suffix, passwordHash: "ci-only-not-a-real-password", role: "ADMIN_STAFF", permissions: ["VIEW_ORDERS"] },
        select: { id: true, username: true, role: true, tokenVersion: true },
      }),
    ]);
    customerId = customer.id;
    adminId = admin.id;
    paymentStaffId = paymentStaff.id;
    orderStaffId = orderStaff.id;

    httpServer = createServer(app);
    await new Promise((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const origin = "http://127.0.0.1:" + httpServer.address().port;
    const token = createAuthToken(customer);
    const headers = {
      Cookie: "auth_token=" + encodeURIComponent(token),
      Origin: "https://persoona.test",
      "Content-Type": "application/json",
    };

    const createResponse = await fetch(origin + "/api/support", {
      method: "POST",
      headers,
      body: JSON.stringify({ topic: "ORDER", content: "درخواست بررسی وضعیت سفارش آزمایشی" }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    ticketId = created.data.id;
    assert.ok(ticketId);

    const messageResponse = await fetch(origin + "/api/support/" + ticketId + "/messages", {
      method: "POST",
      headers,
      body: JSON.stringify({ content: "پیام تکمیلی آزمایشی برای بررسی سفارش" }),
    });
    assert.equal(messageResponse.status, 201);
    const message = await messageResponse.json();
    messageId = message.data.id;
    assert.ok(messageId);

    const ticketEventKey = "SUPPORT_TICKET_CREATED:" + ticketId;
    const messageEventKey = "SUPPORT_CUSTOMER_MESSAGE:" + messageId;
    const paymentEventKey = "PERMISSION_SCOPE_PAYMENT_TEST:" + ticketId;
    const orderEventKey = "PERMISSION_SCOPE_ORDER_TEST:" + ticketId;
    await prisma.$transaction(async (tx) => {
      await enqueueAdminNotification(tx, {
      eventKey: paymentEventKey,
      type: "PAYMENT_ATTENTION",
      title: "اعلان محرمانه بررسی پرداخت آزمایشی",
      message: "این اعلان فقط برای مسئول تطبیق پرداخت است.",
      href: "/admin/payment-reconciliation",
      });
      await enqueueAdminNotification(tx, {
        eventKey: orderEventKey,
        type: "ORDER",
        title: "اعلان اختصاصی سفارش آزمایشی",
        message: "این اعلان فقط برای مسئول مشاهده سفارش‌ها قابل مشاهده است.",
        href: "/admin/orders",
      });
    });
    const [ticketEvent, messageEvent] = await Promise.all([
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: ticketEventKey } }),
      prisma.adminNotificationOutbox.findUnique({ where: { eventKey: messageEventKey } }),
    ]);
    assert.ok(ticketEvent, "Ticket and first message must enqueue atomically.");
    assert.ok(messageEvent, "Customer follow-up must enqueue atomically.");
    assert.equal(messageEvent.payload.message.includes("پیام تکمیلی آزمایشی"), false, "Customer message content must not be copied into admin notification payload.");

    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "support-outbox-test", eventKey: ticketEventKey });
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "support-outbox-test", eventKey: messageEventKey });
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "support-outbox-test", eventKey: paymentEventKey });
    await dispatchAdminNotificationOutboxBatch({ db: prisma, workerId: "support-outbox-test", eventKey: orderEventKey });
    const notifications = await prisma.adminNotification.findMany({
      where: { recipientAdminId: adminId, eventKey: { in: [ticketEventKey, messageEventKey] } },
      select: { eventKey: true },
    });
    assert.deepEqual(new Set(notifications.map((item) => item.eventKey)), new Set([ticketEventKey, messageEventKey]));

    const adminResponse = await fetch(origin + "/api/admin/notifications?limit=20", {
      headers: { Cookie: "auth_token=" + encodeURIComponent(createAuthToken(admin)) },
    });
    assert.equal(adminResponse.status, 200, "Support staff with MANAGE_SUPPORT must be able to view support notifications.");
    const adminPayload = await adminResponse.json();
    assert.ok(adminPayload.items.some((item) => item.title === "درخواست پشتیبانی جدید"));
    assert.ok(adminPayload.items.some((item) => item.title === "پیام جدید مشتری در پشتیبانی"));
    assert.equal(adminPayload.items.some((item) => item.title === "اعلان محرمانه بررسی پرداخت آزمایشی"), false,
      "Support-only staff must not see payment notifications.");

    const markSupportReadResponse = await fetch(origin + "/api/admin/notifications/read-all", {
      method: "PATCH",
      headers: {
        Cookie: "auth_token=" + encodeURIComponent(createAuthToken(admin)),
        Origin: "https://persoona.test",
      },
    });
    assert.equal(markSupportReadResponse.status, 200);

    const orderStaffResponse = await fetch(origin + "/api/admin/notifications?limit=20", {
      headers: { Cookie: "auth_token=" + encodeURIComponent(createAuthToken(orderStaff)) },
    });
    assert.equal(orderStaffResponse.status, 200);
    const orderStaffPayload = await orderStaffResponse.json();
    assert.ok(orderStaffPayload.items.some((item) => item.title === "اعلان اختصاصی سفارش آزمایشی"));
    assert.equal(orderStaffPayload.items.some((item) => item.title === "درخواست پشتیبانی جدید"), false,
      "Order-only staff must not see support notifications.");
    assert.equal(orderStaffPayload.items.some((item) => item.title === "اعلان محرمانه بررسی پرداخت آزمایشی"), false,
      "Order-only staff must not see payment notifications.");

    const paymentStaffResponse = await fetch(origin + "/api/admin/notifications?limit=20", {
      headers: { Cookie: "auth_token=" + encodeURIComponent(createAuthToken(paymentStaff)) },
    });
    assert.equal(paymentStaffResponse.status, 200);
    const paymentStaffPayload = await paymentStaffResponse.json();
    assert.ok(paymentStaffPayload.items.some((item) => item.title === "اعلان محرمانه بررسی پرداخت آزمایشی"));
    const paymentNotification = await prisma.adminNotification.findFirst({
      where: { recipientAdminId: paymentStaffId, eventKey: paymentEventKey },
      select: { readAt: true },
    });
    assert.equal(paymentNotification?.readAt, null, "Mark-all by support staff must not mark payment notifications as read.");
    assert.equal(paymentStaffPayload.items.some((item) => item.title === "درخواست پشتیبانی جدید"), false,
      "Payment-only staff must not see support notifications.");

    const [supportNotificationForPaymentStaff, paymentNotificationForSupportStaff] = await Promise.all([
      prisma.adminNotification.findFirst({
        where: { recipientAdminId: paymentStaffId, eventKey: ticketEventKey },
        select: { id: true, readAt: true },
      }),
      prisma.adminNotification.findFirst({
        where: { recipientAdminId: adminId, eventKey: paymentEventKey },
        select: { id: true, readAt: true },
      }),
    ]);
    assert.ok(supportNotificationForPaymentStaff?.id);
    assert.ok(paymentNotificationForSupportStaff?.id);

    const crossDomainReadAttempts = await Promise.all([
      fetch(origin + "/api/admin/notifications/" + supportNotificationForPaymentStaff.id + "/read", {
        method: "PATCH",
        headers: {
          Cookie: "auth_token=" + encodeURIComponent(createAuthToken(paymentStaff)),
          Origin: "https://persoona.test",
        },
      }),
      fetch(origin + "/api/admin/notifications/" + paymentNotificationForSupportStaff.id + "/read", {
        method: "PATCH",
        headers: {
          Cookie: "auth_token=" + encodeURIComponent(createAuthToken(admin)),
          Origin: "https://persoona.test",
        },
      }),
    ]);
    const crossDomainReadResults = await Promise.all(crossDomainReadAttempts.map((response) => response.json()));
    assert.deepEqual(crossDomainReadResults.map((result) => result.updated), [false, false],
      "Single-read must not change notifications outside the staff member's permission scope.");

    const [supportReadState, paymentReadState] = await Promise.all([
      prisma.adminNotification.findUnique({ where: { id: supportNotificationForPaymentStaff.id }, select: { readAt: true } }),
      prisma.adminNotification.findUnique({ where: { id: paymentNotificationForSupportStaff.id }, select: { readAt: true } }),
    ]);
    assert.equal(supportReadState?.readAt, null);
    assert.equal(paymentReadState?.readAt, null);
  } finally {
    if (httpServer?.listening) await new Promise((resolve) => httpServer.close(resolve));
    const eventKeys = [
      ...(ticketId ? ["SUPPORT_TICKET_CREATED:" + ticketId] : []),
      ...(messageId ? ["SUPPORT_CUSTOMER_MESSAGE:" + messageId] : []),
      ...(ticketId ? ["PERMISSION_SCOPE_PAYMENT_TEST:" + ticketId] : []),
      ...(ticketId ? ["PERMISSION_SCOPE_ORDER_TEST:" + ticketId] : []),
    ];
    if (eventKeys.length) {
      await prisma.adminNotification.deleteMany({ where: { eventKey: { in: eventKeys } } });
      await prisma.adminNotificationOutbox.deleteMany({ where: { eventKey: { in: eventKeys } } });
    }
    if (ticketId) await prisma.supportTicket.deleteMany({ where: { id: ticketId } });
    if (customerId) await prisma.user.deleteMany({ where: { id: customerId } });
    if (adminId) await prisma.user.deleteMany({ where: { id: adminId } });
    if (paymentStaffId) await prisma.user.deleteMany({ where: { id: paymentStaffId } });
    if (orderStaffId) await prisma.user.deleteMany({ where: { id: orderStaffId } });
    await prisma.$disconnect();
  }
});
