import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prisma from "../config/prisma.js";
import { enqueueAdminNotification } from "./adminNotification.service.js";
import { createCustomerOrderInTransaction } from "./order.service.js";
import { releaseStock } from "./stock.service.js";
import { isValidPrivateReceiptStorageKey, validateBankTransferAccountInput } from "../utils/bankTransfer.rules.js";
import { getBankTransferReviewTransition, isBankTransferReceiptSubmissionReady, isBankTransferReviewReady } from "../utils/paymentWorkflow.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { validatePaymentIdempotencyKey, createPaymentRequestFingerprint } from "../utils/paymentIdempotency.js";
import { isCheckoutReplayCompatible } from "../utils/checkoutReplayIntegrity.js";
import { expireUnsubmittedBankTransferCheckouts } from "./bankTransferCheckout.service.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const withSerializableRetry = (operation, maxAttempts = 5) =>
  runSerializableTransaction(prisma, operation, { maxAttempts });
const positiveId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const MAX_ORDER_TOMAN = Math.floor(2147483647 / 10);
const BANK_TRANSFER_RECEIPT_WINDOW_MS = 15 * 60 * 1000;
const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRIVATE_RECEIPT_DIR = path.join(BACKEND_ROOT, "private_uploads", "bank-transfer-receipts");

const publicAccount = ({ id, bankName, accountHolder, cardNumber }) => ({ id, bankName, accountHolder, cardNumber });

const resolvePrivateReceiptFile = async (storageKey, mimeType) => {
  const allowedMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  if (!isValidPrivateReceiptStorageKey(storageKey) || !allowedMimeTypes.has(mimeType)) {
    throw fail(404, "فایل رسید پیدا نشد.");
  }
  const resolved = path.resolve(PRIVATE_RECEIPT_DIR, storageKey);
  if (path.dirname(resolved) !== PRIVATE_RECEIPT_DIR) throw fail(404, "فایل رسید پیدا نشد.");
  try {
    const file = await fs.lstat(resolved);
    if (!file.isFile() || file.isSymbolicLink()) throw fail(404, "فایل رسید پیدا نشد.");
  } catch (error) {
    if (error?.status) throw error;
    if (error?.code === "ENOENT") throw fail(404, "فایل رسید پیدا نشد.");
    throw error;
  }
  return resolved;
};

export const getBankTransferSettings = async () => {
  const settings = await prisma.bankTransferSettings.findUnique({
    where: { id: 1 },
    select: { reviewHoursText: true },
  });
  return settings || { reviewHoursText: "رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند." };
};

export const updateBankTransferSettings = async (input, adminId) => {
  const id = positiveId(adminId);
  const reviewHoursText = typeof input?.reviewHoursText === "string" ? input.reviewHoursText.trim() : "";
  if (!id) throw fail(401, "شناسه مدیر معتبر نیست.");
  if (reviewHoursText.length < 5 || reviewHoursText.length > 240) {
    throw fail(400, "متن ساعات بررسی رسیدها الزامی و حداکثر ۲۴۰ نویسه است.");
  }
  return prisma.$transaction(async (tx) => {
    const data = await tx.bankTransferSettings.upsert({
      where: { id: 1 },
      create: { id: 1, reviewHoursText, updatedById: id },
      update: { reviewHoursText, updatedById: id },
    });
    await tx.adminAuditLog.create({
      data: { adminId: id, action: "BANK_TRANSFER_SETTINGS_UPDATED", targetType: "BANK_TRANSFER_SETTINGS", targetId: 1, details: { reviewHoursText } },
    });
    return data;
  });
};

export const listActiveBankTransferAccounts = async () =>
  (await prisma.bankTransferAccount.findMany({
    where: { isActive: true },
    select: { id: true, bankName: true, accountHolder: true, cardNumber: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  })).map(publicAccount);

export const listBankTransferAccounts = async () =>
  prisma.bankTransferAccount.findMany({
    select: { id: true, bankName: true, accountHolder: true, cardNumber: true, isActive: true, sortOrder: true, createdAt: true, updatedAt: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });

export const createBankTransferAccount = async (input, adminId) => {
  let data;
  try {
    data = validateBankTransferAccountInput(input);
  } catch {
    throw fail(400, "نام بانک، صاحب حساب، شماره کارت ۱۶ رقمی و ترتیب نمایش معتبر الزامی است.");
  }
  const id = positiveId(adminId);
  if (!id) throw fail(401, "شناسه مدیر معتبر نیست.");
  return prisma.$transaction(async (tx) => {
    const account = await tx.bankTransferAccount.create({ data: { ...data, createdById: id } });
    await tx.adminAuditLog.create({
      data: { adminId: id, action: "BANK_TRANSFER_ACCOUNT_CREATED", targetType: "BANK_TRANSFER_ACCOUNT", targetId: account.id, details: { bankName: account.bankName, cardLast4: account.cardNumber.slice(-4) } },
    });
    return account;
  });
};

export const updateBankTransferAccount = async (accountId, input, adminId) => {
  const id = positiveId(accountId);
  const admin = positiveId(adminId);
  if (!id) throw fail(400, "شناسه حساب بانکی معتبر نیست.");
  if (!admin) throw fail(401, "شناسه مدیر معتبر نیست.");
  return withSerializableRetry(async (tx) => {
    const current = await tx.bankTransferAccount.findUnique({ where: { id } });
    if (!current) throw fail(404, "حساب بانکی پیدا نشد.");
    const data = {};
    if (input?.bankName !== undefined || input?.accountHolder !== undefined || input?.cardNumber !== undefined || input?.sortOrder !== undefined) {
      try {
        Object.assign(data, validateBankTransferAccountInput({
          bankName: input.bankName ?? current.bankName,
          accountHolder: input.accountHolder ?? current.accountHolder,
          cardNumber: input.cardNumber ?? current.cardNumber,
          sortOrder: input.sortOrder ?? current.sortOrder,
        }));
      } catch {
        throw fail(400, "اطلاعات حساب مقصد معتبر نیست.");
      }
    }
    if (input?.isActive !== undefined) {
      if (typeof input.isActive !== "boolean") throw fail(400, "وضعیت فعال بودن حساب معتبر نیست.");
      data.isActive = input.isActive;
    }
    if (!Object.keys(data).length) throw fail(400, "تغییری برای ذخیره ارسال نشده است.");
    const account = await tx.bankTransferAccount.update({ where: { id }, data });
    await tx.adminAuditLog.create({
      data: { adminId: admin, action: "BANK_TRANSFER_ACCOUNT_UPDATED", targetType: "BANK_TRANSFER_ACCOUNT", targetId: account.id, details: { bankName: account.bankName, cardLast4: account.cardNumber.slice(-4), isActive: account.isActive } },
    });
    return account;
  });
};

export const startBankTransferOrder = async (userId, shippingMethodId, requestedAccountId, rawIdempotencyKey) => {
  const uid = positiveId(userId), shippingId = positiveId(shippingMethodId);
  const selectedAccountId = requestedAccountId == null || requestedAccountId === "" ? null : positiveId(requestedAccountId);
  if (!uid || !shippingId || (requestedAccountId != null && requestedAccountId !== "" && !selectedAccountId)) throw fail(400, "اطلاعات سفارش یا حساب مقصد معتبر نیست.");
  const idempotencyKey = validatePaymentIdempotencyKey(rawIdempotencyKey);
  const requestFingerprint = createPaymentRequestFingerprint({ userId: uid, provider: "BANK_TRANSFER", shippingMethodId: shippingId, accountId: selectedAccountId });
  let result;
  try {
  result = await withSerializableRetry(async (tx) => {
    const locked = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${uid} FOR UPDATE`;
    if (!locked?.length) throw fail(404, "کاربر پیدا نشد.");

    const existingPayment = await tx.payment.findUnique({
      where: { idempotencyKey },
      include: { order: { include: { items: true } } },
    });
    if (existingPayment) {
      if (existingPayment.requestFingerprint !== requestFingerprint || existingPayment.provider !== "BANK_TRANSFER" ||
          !(await isCheckoutReplayCompatible(tx, uid, existingPayment.order))) {
        throw fail(409, "شناسه درخواست قبلاً برای اطلاعات سفارش یا آدرس دیگری استفاده شده است.");
      }
      const amount = Number(existingPayment.order.totalAmount);
      return {
        paymentId: existingPayment.id, orderId: existingPayment.orderId, amountToman: amount,
        accountId: existingPayment.bankTransferAccountId, bankName: existingPayment.bankTransferBankNameSnapshot,
        accountHolder: existingPayment.bankTransferAccountHolderSnapshot, cardNumber: existingPayment.bankTransferCardNumberSnapshot,
        receiptDeadlineAt: new Date(existingPayment.createdAt.getTime() + BANK_TRANSFER_RECEIPT_WINDOW_MS).toISOString(),
      };
    }

    const activeRequestCount = await tx.payment.count({
      where: {
        provider: "BANK_TRANSFER",
        status: { in: ["CREATED", "UNDER_REVIEW", "REJECTED"] },
        order: { userId: uid, status: "PENDING", archivedAt: null, deletedAt: null },
      },
    });
    if (activeRequestCount >= 5) {
      throw fail(409, "حداکثر ۵ درخواست کارت‌به‌کارت هم‌زمان مجاز است. ابتدا یکی از درخواست‌های قبلی را تعیین‌تکلیف کنید.");
    }

    const account = await tx.bankTransferAccount.findFirst({
      where: { isActive: true, ...(selectedAccountId ? { id: selectedAccountId } : {}) },
      select: { id: true, bankName: true, accountHolder: true, cardNumber: true },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    if (!account && selectedAccountId) throw fail(400, "حساب مقصد انتخاب‌شده دیگر فعال نیست؛ صفحه را تازه‌سازی کنید.");
    if (!account) throw fail(503, "در حال حاضر حساب مقصد کارت‌به‌کارت فعال نیست.");

    const order = await createCustomerOrderInTransaction(tx, uid, shippingId, MAX_ORDER_TOMAN);
    const amount = Number(order.totalAmount);
    const amountRial = amount * 10;
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(amountRial) || amountRial > 2147483647) {
      throw fail(400, "مبلغ سفارش برای پرداخت معتبر نیست.");
    }
    const payment = await tx.payment.create({
      data: {
        orderId: order.id, provider: "BANK_TRANSFER", status: "CREATED", amountRial,
        bankTransferAccountId: account.id,
        bankTransferBankNameSnapshot: account.bankName,
        bankTransferAccountHolderSnapshot: account.accountHolder,
        bankTransferCardNumberSnapshot: account.cardNumber,
        idempotencyKey,
        requestFingerprint,
      },
      select: { id: true, orderId: true, amountRial: true, createdAt: true },
    });
    await tx.adminNotificationOutbox.update({
      where: { eventKey: "ORDER_CREATED:" + order.id },
      data: {
        payload: {
          eventKey: "ORDER_CREATED:" + order.id,
          type: "ORDER",
          title: "سفارش جدید با کارت‌به‌کارت ثبت شد",
          message: "سفارش شماره " + order.id + " با روش کارت‌به‌کارت ثبت شد.",
          href: "/admin/orders",
          orderId: order.id,
          paymentId: payment.id,
        },
      },
    });
    return {
      paymentId: payment.id, orderId: order.id, amountToman: amount,
      accountId: account.id, bankName: account.bankName,
      accountHolder: account.accountHolder, cardNumber: account.cardNumber,
      receiptDeadlineAt: new Date(payment.createdAt.getTime() + BANK_TRANSFER_RECEIPT_WINDOW_MS).toISOString(),
    };
  });
  } catch (error) {
    if (error?.code !== "P2002") throw error;
    const existingPayment = await prisma.payment.findUnique({
      where: { idempotencyKey },
      include: { order: { include: { items: true } } },
    });
    if (!existingPayment) throw error;
    if (existingPayment.requestFingerprint !== requestFingerprint || existingPayment.provider !== "BANK_TRANSFER" ||
        !(await isCheckoutReplayCompatible(prisma, uid, existingPayment.order))) {
      throw fail(409, "شناسه درخواست قبلاً برای اطلاعات سفارش یا آدرس دیگری استفاده شده است.");
    }
    const amount = Number(existingPayment.order.totalAmount);
    result = {
      paymentId: existingPayment.id, orderId: existingPayment.orderId, amountToman: amount,
      accountId: existingPayment.bankTransferAccountId, bankName: existingPayment.bankTransferBankNameSnapshot,
      accountHolder: existingPayment.bankTransferAccountHolderSnapshot, cardNumber: existingPayment.bankTransferCardNumberSnapshot,
      receiptDeadlineAt: new Date(existingPayment.createdAt.getTime() + BANK_TRANSFER_RECEIPT_WINDOW_MS).toISOString(),
    };
  }

  return result;
};

export const submitBankTransferReceipt = async (userId, paymentId, file, note = "") => {
  const uid = positiveId(userId), pid = positiveId(paymentId);
  if (!uid || !pid) throw fail(400, "شناسه پرداخت معتبر نیست.");
  if (!file?.filename || !file?.path || !Number.isSafeInteger(file.size) || file.size < 1) throw fail(400, "تصویر رسید معتبر ارسال نشده است.");
  const customerNote = typeof note === "string" ? note.trim() : "";
  if (customerNote.length > 500) throw fail(400, "توضیحات رسید نباید بیشتر از ۵۰۰ نویسه باشد.");
  let previousReceiptStorageKey = null;
  try {
    const result = await withSerializableRetry(async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id: pid, provider: "BANK_TRANSFER", order: { userId: uid, status: "PENDING", archivedAt: null, deletedAt: null } },
        include: { bankTransferSubmission: true, order: { select: { id: true, totalAmount: true } } },
      });
      if (!payment) throw fail(404, "پرداخت یا سفارش متعلق به این حساب پیدا نشد.");
      if (!isBankTransferReceiptSubmissionReady({
        paymentStatus: payment.status,
        submissionStatus: payment.bankTransferSubmission?.status ?? null,
        orderStatus: "PENDING",
        archivedAt: null,
      })) {
        throw fail(409, "برای این پرداخت امکان ثبت یا ارسال مجدد رسید وجود ندارد.");
      }
      // مهلت ۱۵ دقیقه‌ای فقط برای اولین ارسال رسید است؛ پس از رد رسید،
      // مشتری می‌تواند بدون محدودیت زمانی رسید اصلاح‌شده را دوباره ارسال کند.
      if (
        payment.status === "CREATED" &&
        payment.createdAt.getTime() + BANK_TRANSFER_RECEIPT_WINDOW_MS <= Date.now()
      ) {
        throw fail(410, "مهلت ۱۵ دقیقه‌ای ارسال رسید به پایان رسیده است؛ سفارش به سبد خرید بازگردانده شده است.");
      }
      previousReceiptStorageKey = payment.bankTransferSubmission?.receiptStorageKey || null;
      if (!payment.bankTransferBankNameSnapshot || !payment.bankTransferAccountHolderSnapshot || !payment.bankTransferCardNumberSnapshot) {
        throw fail(409, "اطلاعات حساب مقصد برای این پرداخت ثبت نشده است؛ با پشتیبانی تماس بگیرید.");
      }
      const receiptBuffer = await fs.readFile(file.path);
      const sha256 = crypto.createHash("sha256").update(receiptBuffer).digest("hex");
      const submissionData = {
        accountId: payment.bankTransferAccountId, bankNameSnapshot: payment.bankTransferBankNameSnapshot,
        accountHolderSnapshot: payment.bankTransferAccountHolderSnapshot, cardNumberSnapshot: payment.bankTransferCardNumberSnapshot,
        receiptStorageKey: file.filename, receiptMimeType: file.mimetype, receiptSize: file.size,
        receiptSha256: sha256, customerNote: customerNote || null,
        status: "PENDING", rejectionReason: null, reviewedById: null, reviewedAt: null,
      };
      const submission = payment.bankTransferSubmission
        ? await tx.bankTransferSubmission.update({ where: { id: payment.bankTransferSubmission.id }, data: submissionData })
        : await tx.bankTransferSubmission.create({ data: { ...submissionData, paymentId: pid } });
      const updated = await tx.payment.updateMany({ where: { id: pid, status: payment.status }, data: { status: "UNDER_REVIEW" } });
      if (updated.count !== 1) throw fail(409, "وضعیت پرداخت هم‌زمان تغییر کرده است.");
      await tx.adminAuditLog.create({
        data: { action: "BANK_TRANSFER_SUBMITTED", targetType: "BANK_TRANSFER_SUBMISSION", targetId: submission.id, orderId: payment.order.id, details: { paymentId: pid, userId: uid, amountRial: payment.amountRial } },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_RECEIPT:" + submission.id,
        type: "PAYMENT_REVIEW",
        title: "رسید کارت‌به‌کارت جدید ثبت شد",
        message: "رسید پرداخت سفارش شماره " + payment.order.id + " برای بررسی مدیریت ارسال شد.",
        href: "/admin/bank-transfers",
        orderId: payment.order.id,
        paymentId: pid,
      });
      return { id: submission.id, status: submission.status, orderId: payment.order.id };
    });
    if (previousReceiptStorageKey && previousReceiptStorageKey !== file.filename) {
      await fs.unlink(path.join(PRIVATE_RECEIPT_DIR, path.basename(previousReceiptStorageKey))).catch(() => {});
    }
    return result;
  } catch (error) {
    await fs.unlink(file.path).catch(() => {});
    throw error;
  }
};



export const expireUnsubmittedBankTransfers = async () => {
  const cutoff = new Date(Date.now() - BANK_TRANSFER_RECEIPT_WINDOW_MS);
  const candidates = await prisma.payment.findMany({
    where: {
      provider: "BANK_TRANSFER",
      status: "CREATED",
      createdAt: { lte: cutoff },
      bankTransferSubmission: { is: null },
      order: { status: "PENDING", archivedAt: null, deletedAt: null },
    },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 100,
  });

  let expiredCount = 0;
  for (const candidate of candidates) {
    const expired = await withSerializableRetry(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: candidate.id },
        include: {
          bankTransferSubmission: { select: { id: true } },
          order: {
            include: {
              items: {
                orderBy: { id: "asc" },
                select: { id: true, productId: true, productCode: true, title: true, color: true, quantity: true },
              },
            },
          },
        },
      });
      if (!payment || payment.provider !== "BANK_TRANSFER" || payment.status !== "CREATED" ||
          payment.bankTransferSubmission ||
          payment.createdAt.getTime() + BANK_TRANSFER_RECEIPT_WINDOW_MS > Date.now() ||
          payment.order.status !== "PENDING" || payment.order.archivedAt) return false;

      const paymentClaim = await tx.payment.updateMany({
        where: { id: payment.id, provider: "BANK_TRANSFER", status: "CREATED", bankTransferSubmission: { is: null } },
        data: { status: "FAILED" },
      });
      if (paymentClaim.count !== 1) return false;

      const orderClaim = await tx.order.updateMany({
        where: { id: payment.orderId, status: "PENDING", archivedAt: null, stockReleasedAt: null },
        data: { status: "CANCELLED", cancellationReason: "عدم ارسال رسید کارت‌به‌کارت در مهلت ۱۵ دقیقه‌ای", stockReleasedAt: new Date() },
      });
      if (orderClaim.count !== 1) throw fail(409, "وضعیت سفارش هنگام انقضای کارت‌به‌کارت تغییر کرده است.");

      let restoredCartItems = 0;
      let unavailableItems = 0;
      const cart = payment.order.userId ? await tx.cart.upsert({
        where: { userId: payment.order.userId },
        create: { userId: payment.order.userId },
        update: {},
        select: { id: true },
      }) : null;
      for (const item of payment.order.items) {
        let product = item.productId
          ? await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } })
          : null;
        if (!product && item.productCode) product = await tx.product.findFirst({ where: { productCode: item.productCode }, select: { id: true } });
        if (!product) { unavailableItems += 1; continue; }
        await releaseStock(tx, { productId: product.id, color: item.color || "", quantity: item.quantity });
        if (!cart) { unavailableItems += 1; continue; }
        await tx.cartItem.upsert({
          where: { cartId_productId_color: { cartId: cart.id, productId: product.id, color: item.color || "" } },
          create: { cartId: cart.id, productId: product.id, color: item.color || "", quantity: item.quantity },
          update: { quantity: { increment: item.quantity } },
        });
        restoredCartItems += 1;
      }

      await tx.adminAuditLog.create({
        data: {
          action: "ORDER_STATUS_CHANGED", targetType: "ORDER", targetId: payment.orderId, orderId: payment.orderId,
          details: { from: "PENDING", to: "CANCELLED", reason: "NO_RECEIPT_AFTER_15_MINUTES" },
        },
      });
      await tx.adminAuditLog.create({
        data: {
          action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED", targetType: "PAYMENT", targetId: payment.id, orderId: payment.orderId,
          details: { reason: "NO_RECEIPT_AFTER_15_MINUTES", restoredCartItems, unavailableItems },
        },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_EXPIRED_UNSUBMITTED:" + payment.id,
        type: "PAYMENT_FAILED",
        title: "درخواست کارت‌به‌کارت منقضی شد",
        message: "به‌دلیل ارسال‌نشدن رسید در مهلت مقرر، پرداخت سفارش شماره " + payment.orderId + " منقضی و سفارش لغو شد.",
        href: "/admin/bank-transfers",
        orderId: payment.orderId,
        paymentId: payment.id,
      });
      return { paymentId: payment.id, orderId: payment.orderId };
    });
    if (expired) {
      expiredCount += 1;
    }
  }
  const checkoutExpiry = await expireUnsubmittedBankTransferCheckouts();
  return { expiredCount: expiredCount + checkoutExpiry.expiredCount };
};
export const getCustomerBankTransferStatus = async (userId, paymentId) => {
  const uid = positiveId(userId), pid = positiveId(paymentId);
  if (!uid || !pid) throw fail(400, "شناسه پرداخت معتبر نیست.");
  const payment = await prisma.payment.findFirst({
    where: { id: pid, provider: "BANK_TRANSFER", order: { userId: uid } },
    select: { id: true, orderId: true, status: true, amountRial: true, bankTransferSubmission: { select: { status: true, rejectionReason: true, createdAt: true, reviewedAt: true } } },
  });
  if (!payment) throw fail(404, "پرداخت پیدا نشد.");
  return payment;
};

export const getBankTransferReviewQueue = async ({ page = 1, pageSize = 20 } = {}) => {
  const p = Math.min(Math.max(Number(page) || 1, 1), 100000);
  const size = Math.min(Math.max(Number(pageSize) || 20, 1), 1000);
  // New post-approval checkout payments are represented by their
  // BankTransferCheckoutSubmission, so keep them out of the legacy queue.
  const where = { provider: "BANK_TRANSFER", checkoutAttemptId: null };
  const [total, payments] = await prisma.$transaction([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      include: {
        bankTransferSubmission: true,
        order: {
          select: {
            id: true, totalAmount: true, status: true, createdAt: true,
            user: { select: { id: true, username: true, phone: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (p - 1) * size,
      take: size,
    }),
  ]);
  return {
    items: payments.map((payment) => {
      const submission = payment.bankTransferSubmission;
      const { receiptStorageKey, receiptSha256, ...safeSubmission } = submission || {};
      return {
        ...safeSubmission,
        id: submission?.id ?? payment.id,
        paymentId: payment.id,
        status: submission?.status ?? payment.status,
        receiptAvailable: Boolean(receiptStorageKey),
        payment: {
          id: payment.id,
          amountRial: payment.amountRial,
          orderId: payment.orderId,
          status: payment.status,
          order: payment.order,
        },
      };
    }),
    pagination: { page: p, pageSize: size, total, totalPages: Math.ceil(total / size) },
  };
};

export const getCustomerPrivateReceiptPath = async (userId, paymentId) => {
  const uid = positiveId(userId), pid = positiveId(paymentId);
  if (!uid || !pid) throw fail(400, "شناسه پرداخت معتبر نیست.");
  const payment = await prisma.payment.findFirst({
    where: { id: pid, provider: "BANK_TRANSFER", order: { userId: uid } },
    select: {
      id: true,
      order: { select: { id: true } },
      bankTransferSubmission: { select: { receiptStorageKey: true, receiptMimeType: true } },
    },
  });
  if (!payment?.bankTransferSubmission) throw fail(404, "رسید پرداخت پیدا نشد.");
  const resolved = await resolvePrivateReceiptFile(
    payment.bankTransferSubmission.receiptStorageKey,
    payment.bankTransferSubmission.receiptMimeType,
  );
  return { path: resolved, mimeType: payment.bankTransferSubmission.receiptMimeType, orderId: payment.order.id };
};

export const getPrivateReceiptPath = async (submissionId) => {
  const id = positiveId(submissionId);
  if (!id) throw fail(400, "شناسه رسید معتبر نیست.");
  const submission = await prisma.bankTransferSubmission.findUnique({ where: { id }, select: { receiptStorageKey: true, receiptMimeType: true, payment: { select: { order: { select: { id: true } } } } } });
  if (!submission) throw fail(404, "رسید پیدا نشد.");
  const resolved = await resolvePrivateReceiptFile(submission.receiptStorageKey, submission.receiptMimeType);
  return { path: resolved, mimeType: submission.receiptMimeType, orderId: submission.payment.order.id };
};

export const reviewBankTransfer = async (submissionId, decision, reason, adminId) => {
  const sid = positiveId(submissionId), aid = positiveId(adminId);
  if (!sid || !aid || !["APPROVE", "REJECT"].includes(decision)) throw fail(400, "اطلاعات بررسی پرداخت معتبر نیست.");
  const rejectionReason = typeof reason === "string" ? reason.trim() : "";
  if (decision === "REJECT" && (!rejectionReason || rejectionReason.length > 500)) throw fail(400, "برای رد رسید، علت معتبر و حداکثر ۵۰۰ نویسه الزامی است.");
  const result = await withSerializableRetry(async (tx) => {
    const submission = await tx.bankTransferSubmission.findUnique({ where: { id: sid }, include: { payment: { include: { order: { select: { id: true, status: true, archivedAt: true, deletedAt: true } } } } } });
    if (!submission) throw fail(404, "رسید پیدا نشد.");
    if (!isBankTransferReviewReady({
      submissionStatus: submission.status,
      paymentStatus: submission.payment.status,
      orderStatus: submission.payment.order.status,
      archivedAt: submission.payment.order.archivedAt,
    }) || submission.payment.order.deletedAt) throw fail(409, "این رسید قبلاً بررسی شده یا سفارش دیگر در انتظار پرداخت نیست.");
    const transition = getBankTransferReviewTransition(decision);
    if (!transition) throw fail(400, "تصمیم بررسی پرداخت معتبر نیست.");
    const now = new Date();
    const next = transition.submissionStatus;
    const claimed = await tx.bankTransferSubmission.updateMany({ where: { id: sid, status: "PENDING" }, data: { status: next, reviewedById: aid, reviewedAt: now, rejectionReason: decision === "REJECT" ? rejectionReason : null } });
    if (claimed.count !== 1) throw fail(409, "رسید هم‌زمان توسط مدیر دیگری بررسی شده است.");
    const payment = await tx.payment.updateMany({ where: { id: submission.paymentId, status: "UNDER_REVIEW" }, data: { status: transition.paymentStatus, verifiedAt: decision === "APPROVE" ? now : null } });
    if (payment.count !== 1) throw fail(409, "وضعیت پرداخت هم‌زمان تغییر کرده است.");
    if (decision === "APPROVE") {
      const order = await tx.order.updateMany({ where: { id: submission.payment.order.id, status: "PENDING", archivedAt: null }, data: { status: transition.orderStatus, confirmedAt: now } });
      if (order.count !== 1) throw fail(409, "وضعیت سفارش هم‌زمان تغییر کرده است.");
    }
    await tx.adminAuditLog.create({ data: { adminId: aid, action: decision === "APPROVE" ? "BANK_TRANSFER_APPROVED" : "BANK_TRANSFER_REJECTED", targetType: "BANK_TRANSFER_SUBMISSION", targetId: sid, orderId: submission.payment.order.id, details: { paymentId: submission.paymentId, amountRial: submission.payment.amountRial, rejectionReason: decision === "REJECT" ? rejectionReason : null } } });
    const event = {
      eventKey: "BANK_TRANSFER_REVIEWED:" + sid,
      type: decision === "APPROVE" ? "PAYMENT_SUCCESS" : "PAYMENT_FAILED",
      title: decision === "APPROVE" ? "پرداخت کارت‌به‌کارت تأیید شد" : "رسید کارت‌به‌کارت رد شد",
      message: decision === "APPROVE"
        ? "پرداخت سفارش شماره " + submission.payment.order.id + " توسط مدیریت تأیید شد."
        : "رسید پرداخت سفارش شماره " + submission.payment.order.id + " رد شد و نیازمند پیگیری مشتری است.",
      href: "/admin/bank-transfers",
      orderId: submission.payment.order.id,
      paymentId: submission.paymentId,
    };
    await enqueueAdminNotification(tx, event);
    return { submissionId: sid, paymentId: submission.paymentId, paymentStatus: decision === "APPROVE" ? "PAID" : "REJECTED", orderId: submission.payment.order.id };
  });

  return result;
};

export const deleteBankTransferRequest = async (paymentId, adminId) => {
  const pid = positiveId(paymentId), aid = positiveId(adminId);
  if (!pid || !aid) throw fail(400, "شناسه درخواست یا مدیر معتبر نیست.");
  const result = await withSerializableRetry(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: pid, provider: "BANK_TRANSFER" },
      include: {
        order: {
          include: {
            items: {
              orderBy: { id: "asc" },
              select: { id: true, productId: true, productCode: true, color: true, quantity: true },
            },
            payments: {
              include: { bankTransferSubmission: { select: { receiptStorageKey: true } } },
            },
          },
        },
      },
    });
    if (!payment) throw fail(404, "درخواست کارت‌به‌کارت پیدا نشد.");
    const order = payment.order;
    const paymentIds = order.payments.map((entry) => entry.id);
    const receiptKeys = order.payments
      .map((entry) => entry.bankTransferSubmission?.receiptStorageKey)
      .filter((key) => typeof key === "string" && isValidPrivateReceiptStorageKey(key));

    if (order.status === "PENDING" && !order.stockReleasedAt) {
      const cart = order.userId ? await tx.cart.upsert({
        where: { userId: order.userId },
        create: { userId: order.userId },
        update: {},
        select: { id: true },
      }) : null;
      for (const item of order.items) {
        let product = item.productId
          ? await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } })
          : null;
        if (!product && item.productCode) {
          product = await tx.product.findFirst({ where: { productCode: item.productCode }, select: { id: true } });
        }
        if (!product) continue;
        await releaseStock(tx, { productId: product.id, color: item.color || "", quantity: item.quantity });
        if (cart) {
          await tx.cartItem.upsert({
            where: { cartId_productId_color: { cartId: cart.id, productId: product.id, color: item.color || "" } },
            create: { cartId: cart.id, productId: product.id, color: item.color || "", quantity: item.quantity },
            update: { quantity: { increment: item.quantity } },
          });
        }
      }
    }

    await tx.bankTransferSubmission.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await tx.payment.deleteMany({ where: { orderId: order.id } });
    await tx.order.delete({ where: { id: order.id } });
    await tx.adminAuditLog.deleteMany({ where: { orderId: order.id } });
    await tx.adminAuditLog.create({
      data: {
        adminId: aid,
        action: "ORDER_DELETED",
        targetType: "BANK_TRANSFER_REQUEST",
        targetId: pid,
        orderId: order.id,
        details: { provider: "BANK_TRANSFER", deletedPaymentCount: paymentIds.length },
      },
    });
    return { orderId: order.id, paymentIds, receiptKeys };
  });

  await Promise.all(result.receiptKeys.map((key) =>
    fs.unlink(path.join(PRIVATE_RECEIPT_DIR, path.basename(key))).catch((error) => {
      if (error?.code !== "ENOENT") throw error;
    })
  ));
  return { orderId: result.orderId, deleted: true };
};

export const privateReceiptDirectory = PRIVATE_RECEIPT_DIR;


// Permanently purge orders whose seven-day recovery window has expired.
export const purgeExpiredSoftDeletedOrders = async () => {
  const cutoff = new Date(Date.now() - 7 * 86400000);
  const candidates = await prisma.order.findMany({
    where: { deletedAt: { lte: cutoff } },
    select: { id: true },
    orderBy: { deletedAt: "asc" },
    take: 100,
  });
  let purged = 0;
  for (const candidate of candidates) {
    const result = await withSerializableRetry(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: candidate.id, deletedAt: { lte: cutoff } },
        include: {
          items: { orderBy: { id: "asc" }, select: { productId: true, productCode: true, color: true, quantity: true } },
          payments: { include: { bankTransferSubmission: { select: { receiptStorageKey: true } } } },
        },
      });
      if (!order) return null;
      if (order.status === "PENDING" && !order.stockReleasedAt) {
        const cart = order.userId ? await tx.cart.upsert({ where: { userId: order.userId }, create: { userId: order.userId }, update: {}, select: { id: true } }) : null;
        for (const item of order.items) {
          let product = item.productId ? await tx.product.findUnique({ where: { id: item.productId }, select: { id: true } }) : null;
          if (!product && item.productCode) product = await tx.product.findFirst({ where: { productCode: item.productCode }, select: { id: true } });
          if (!product) continue;
          await releaseStock(tx, { productId: product.id, color: item.color || "", quantity: item.quantity });
          if (cart) await tx.cartItem.upsert({ where: { cartId_productId_color: { cartId: cart.id, productId: product.id, color: item.color || "" } }, create: { cartId: cart.id, productId: product.id, color: item.color || "", quantity: item.quantity }, update: { quantity: { increment: item.quantity } } });
        }
      }
      const receiptKeys = order.payments.map((p) => p.bankTransferSubmission?.receiptStorageKey).filter((key) => typeof key === "string" && isValidPrivateReceiptStorageKey(key));
      await tx.bankTransferSubmission.deleteMany({ where: { paymentId: { in: order.payments.map((p) => p.id) } } });
      await tx.payment.deleteMany({ where: { orderId: order.id } });
      await tx.order.delete({ where: { id: order.id } });
      await tx.adminAuditLog.deleteMany({ where: { orderId: order.id } });
      await tx.adminAuditLog.create({ data: { adminId: null, action: "ORDER_PURGED", targetType: "ORDER", targetId: order.id, details: { purgedAt: new Date().toISOString(), deletedById: order.deletedById, retainedMinimalAudit: true } } });
      return { receiptKeys };
    });
    if (!result) continue;
    await Promise.all(result.receiptKeys.map((key) => fs.unlink(path.join(PRIVATE_RECEIPT_DIR, path.basename(key))).catch((error) => { if (error?.code !== "ENOENT") throw error; })));
    purged += 1;
  }
  return { purged };
};
