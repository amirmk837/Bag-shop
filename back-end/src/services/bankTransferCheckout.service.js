import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prisma from "../config/prisma.js";
import { buildCheckoutSnapshot } from "./payment.service.js";
import { createPaidOrderFromCheckoutSnapshotInTransaction } from "./order.service.js";
import { enqueueAdminNotification } from "./adminNotification.service.js";
import { encryptPaymentSecret, decryptPaymentSecret } from "../utils/paymentSettings.crypto.js";
import { validatePaymentIdempotencyKey, createPaymentRequestFingerprint } from "../utils/paymentIdempotency.js";
import { isValidPrivateReceiptStorageKey } from "../utils/bankTransfer.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const positiveId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const withSerializableRetry = (operation) =>
  runSerializableTransaction(prisma, operation, { maxAttempts: 5, baseDelayMs: 40 });
const RECEIPT_WINDOW_MS = 15 * 60 * 1000;
const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRIVATE_RECEIPT_DIR = path.join(BACKEND_ROOT, "private_uploads", "bank-transfer-receipts");
const ALLOWED_RECEIPT_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);

const resolveReceiptFile = async (storageKey, mimeType) => {
  if (!isValidPrivateReceiptStorageKey(storageKey) || !ALLOWED_RECEIPT_MIME_TYPES.has(mimeType)) {
    throw fail(404, "فایل رسید پیدا نشد.");
  }
  const resolved = path.resolve(PRIVATE_RECEIPT_DIR, storageKey);
  if (path.dirname(resolved) !== PRIVATE_RECEIPT_DIR) throw fail(404, "فایل رسید پیدا نشد.");
  try {
    const stat = await fs.lstat(resolved);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail(404, "فایل رسید پیدا نشد.");
  } catch (error) {
    if (error?.status) throw error;
    if (error?.code === "ENOENT") throw fail(404, "فایل رسید پیدا نشد.");
    throw error;
  }
  return resolved;
};

const toPublicAttempt = (attempt) => ({
  checkoutAttemptId: attempt.id,
  orderId: attempt.payment?.orderId ?? null,
  status: attempt.status,
  amountRial: attempt.amountRial,
  amountToman: Math.floor(attempt.amountRial / 10),
  accountId: attempt.bankTransferAccountId,
  bankName: attempt.bankTransferBankNameSnapshot,
  accountHolder: attempt.bankTransferAccountHolderSnapshot,
  cardNumber: attempt.bankTransferCardNumberSnapshot,
  receiptStatus: attempt.bankTransferSubmission?.status ?? null,
  rejectionReason: attempt.bankTransferSubmission?.rejectionReason ?? null,
  receiptDeadlineAt: new Date(attempt.createdAt.getTime() + RECEIPT_WINDOW_MS).toISOString(),
});

export const startBankTransferCheckout = async (userId, shippingMethodId, requestedAccountId, rawIdempotencyKey) => {
  const uid = positiveId(userId);
  const shippingId = positiveId(shippingMethodId);
  const accountId = positiveId(requestedAccountId);
  if (!uid || !shippingId || !accountId) throw fail(400, "اطلاعات سفارش یا حساب مقصد معتبر نیست.");
  const idempotencyKey = validatePaymentIdempotencyKey(rawIdempotencyKey);

  const attempt = await withSerializableRetry(async (tx) => {
    const locked = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${uid} FOR UPDATE`;
    if (!locked?.length) throw fail(404, "کاربر پیدا نشد.");

    const existing = await tx.checkoutPaymentAttempt.findUnique({
      where: { idempotencyKey },
      include: { payment: { select: { orderId: true } }, bankTransferSubmission: true },
    });
    if (existing) {
      if (existing.userId !== uid || existing.provider !== "BANK_TRANSFER") {
        throw fail(409, "شناسه درخواست قبلاً برای روش پرداخت یا اطلاعات دیگری استفاده شده است.");
      }
      if (existing.status === "CREATED") {
        const { snapshot } = await buildCheckoutSnapshot(tx, uid, shippingId);
        const fingerprint = createPaymentRequestFingerprint({
          userId: uid, provider: "BANK_TRANSFER", checkoutSnapshot: snapshot, accountId,
        });
        if (existing.requestFingerprint !== fingerprint) {
          throw fail(409, "سبد خرید، نشانی یا حساب مقصد پس از شروع پرداخت تغییر کرده است؛ تلاش پرداخت قبلی را تعیین‌تکلیف کنید.");
        }
      }
      return existing;
    }

    const activeAttempt = await tx.checkoutPaymentAttempt.findFirst({
      where: {
        userId: uid,
        OR: [
          { status: { in: ["CREATED", "REQUESTING", "REQUESTED", "NEEDS_REVIEW"] } },
          { provider: "BANK_TRANSFER", status: "FAILED", bankTransferSubmission: { is: { status: "REJECTED" } } },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, provider: true },
    });
    if (activeAttempt?.status === "NEEDS_REVIEW") {
      throw fail(409, "پرداخت قبلی نیازمند بررسی مدیریت است؛ تا تعیین‌تکلیف وجه، پرداخت تازه‌ای آغاز نکنید.");
    }
    if (activeAttempt?.status === "FAILED") {
      throw fail(409, "رسید پرداخت قبلی رد شده است؛ همان تلاش را اصلاح و دوباره ارسال کنید.");
    }
    if (activeAttempt) throw fail(409, "یک تلاش پرداخت قبلی هنوز تعیین‌تکلیف نشده است؛ ابتدا وضعیت آن را بررسی کنید.");

    const legacyPayment = await tx.payment.findFirst({
      where: {
        provider: { in: ["ZARINPAL", "BANK_TRANSFER"] },
        status: { in: ["CREATED", "REQUESTING", "REQUESTED", "UNDER_REVIEW", "REJECTED"] },
        order: { userId: uid, status: "PENDING", archivedAt: null, deletedAt: null },
      },
      select: { id: true },
    });
    if (legacyPayment) {
      throw fail(409, "برای این حساب یک پرداخت قدیمیِ تعیین‌تکلیف‌نشده وجود دارد؛ ابتدا آن را بررسی کنید.");
    }

    const account = await tx.bankTransferAccount.findFirst({
      where: { id: accountId, isActive: true },
      select: { id: true, bankName: true, accountHolder: true, cardNumber: true },
    });
    if (!account) throw fail(400, "حساب مقصد انتخاب‌شده دیگر فعال نیست؛ صفحه را تازه‌سازی کنید.");

    const { amountRial, snapshot } = await buildCheckoutSnapshot(tx, uid, shippingId);
    const requestFingerprint = createPaymentRequestFingerprint({
      userId: uid, provider: "BANK_TRANSFER", checkoutSnapshot: snapshot, accountId,
    });
    const created = await tx.checkoutPaymentAttempt.create({
      data: {
        userId: uid,
        provider: "BANK_TRANSFER",
        status: "CREATED",
        amountRial,
        idempotencyKey,
        requestFingerprint,
        checkoutSnapshotEncrypted: encryptPaymentSecret(JSON.stringify(snapshot)),
        bankTransferAccountId: account.id,
        bankTransferBankNameSnapshot: account.bankName,
        bankTransferAccountHolderSnapshot: account.accountHolder,
        bankTransferCardNumberSnapshot: account.cardNumber,
      },
      include: { payment: { select: { orderId: true } }, bankTransferSubmission: true },
    });

    await enqueueAdminNotification(tx, {
      eventKey: "BANK_TRANSFER_CHECKOUT_CREATED:" + created.id,
      type: "PAYMENT_ATTENTION",
      title: "تلاش جدید کارت‌به‌کارت ایجاد شد",
      message: "تلاش پرداخت کارت‌به‌کارت با شناسه " + created.id + " ایجاد شد؛ هنوز سفارش یا رزرو موجودی ساخته نشده است.",
      href: "/admin/bank-transfers",
    });
    return created;
  });

  return toPublicAttempt(attempt);
};

export const submitBankTransferCheckoutReceipt = async (userId, checkoutAttemptId, file, note = "") => {
  const uid = positiveId(userId);
  const attemptId = positiveId(checkoutAttemptId);
  if (!uid || !attemptId) throw fail(400, "شناسه تلاش پرداخت معتبر نیست.");
  if (!file?.filename || !file?.path || !Number.isSafeInteger(file.size) || file.size < 1 ||
      !isValidPrivateReceiptStorageKey(file.filename) || !ALLOWED_RECEIPT_MIME_TYPES.has(file.mimetype)) {
    throw fail(400, "تصویر رسید معتبر ارسال نشده است.");
  }
  const customerNote = typeof note === "string" ? note.trim() : "";
  if (customerNote.length > 500) throw fail(400, "توضیحات رسید نباید بیشتر از ۵۰۰ نویسه باشد.");

  let previousReceiptStorageKey = null;
  try {
    const receiptBuffer = await fs.readFile(file.path);
    const receiptSha256 = crypto.createHash("sha256").update(receiptBuffer).digest("hex");
    const result = await withSerializableRetry(async (tx) => {
      const attempt = await tx.checkoutPaymentAttempt.findFirst({
        where: { id: attemptId, userId: uid, provider: "BANK_TRANSFER" },
        include: { bankTransferSubmission: true },
      });
      if (!attempt) throw fail(404, "تلاش پرداخت پیدا نشد.");

      const currentSubmission = attempt.bankTransferSubmission;
      const isFirstSubmission = attempt.status === "CREATED" && !currentSubmission;
      const isResubmission = attempt.status === "FAILED" && currentSubmission?.status === "REJECTED";
      if (!isFirstSubmission && !isResubmission) {
        throw fail(409, "برای این تلاش پرداخت امکان ثبت یا ارسال مجدد رسید وجود ندارد.");
      }
      if (isFirstSubmission && attempt.createdAt.getTime() + RECEIPT_WINDOW_MS <= Date.now()) {
        throw fail(410, "مهلت ۱۵ دقیقه‌ای ارسال رسید به پایان رسیده است؛ سبد خرید شما محفوظ مانده است. یک تلاش پرداخت تازه آغاز کنید.");
      }
      if (!attempt.bankTransferBankNameSnapshot || !attempt.bankTransferAccountHolderSnapshot || !attempt.bankTransferCardNumberSnapshot) {
        throw fail(409, "اطلاعات حساب مقصد برای این پرداخت ثبت نشده است؛ با پشتیبانی تماس بگیرید.");
      }

      previousReceiptStorageKey = currentSubmission?.receiptStorageKey || null;
      const submissionData = {
        accountId: attempt.bankTransferAccountId,
        bankNameSnapshot: attempt.bankTransferBankNameSnapshot,
        accountHolderSnapshot: attempt.bankTransferAccountHolderSnapshot,
        cardNumberSnapshot: attempt.bankTransferCardNumberSnapshot,
        receiptStorageKey: file.filename,
        receiptMimeType: file.mimetype,
        receiptSize: file.size,
        receiptSha256,
        customerNote: customerNote || null,
        status: "PENDING",
        rejectionReason: null,
        reviewedById: null,
        reviewedAt: null,
      };
      const submission = currentSubmission
        ? await tx.bankTransferCheckoutSubmission.update({
            where: { id: currentSubmission.id },
            data: submissionData,
          })
        : await tx.bankTransferCheckoutSubmission.create({
            data: { ...submissionData, checkoutAttemptId: attemptId },
          });

      const claimed = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: attemptId, userId: uid, status: attempt.status },
        data: { status: "REQUESTED" },
      });
      if (claimed.count !== 1) throw fail(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");

      await tx.adminAuditLog.create({
        data: {
          action: "BANK_TRANSFER_SUBMITTED",
          targetType: "BANK_TRANSFER_CHECKOUT_SUBMISSION",
          targetId: submission.id,
          details: { checkoutAttemptId: attemptId, userId: uid, amountRial: attempt.amountRial },
        },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_CHECKOUT_RECEIPT:" + submission.id + ":" + Date.now(),
        type: "PAYMENT_REVIEW",
        title: "رسید کارت‌به‌کارت جدید ثبت شد",
        message: "رسید تلاش پرداخت شماره " + attemptId + " برای بررسی مدیریت ارسال شد؛ هنوز سفارش ایجاد نشده است.",
        href: "/admin/bank-transfers",
      });
      return { id: submission.id, checkoutAttemptId: attemptId, status: "PENDING", attemptStatus: "REQUESTED" };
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

export const getBankTransferCheckoutStatus = async (userId, checkoutAttemptId) => {
  const uid = positiveId(userId);
  const attemptId = positiveId(checkoutAttemptId);
  if (!uid || !attemptId) throw fail(400, "شناسه تلاش پرداخت معتبر نیست.");

  // Expire an unanswered card-transfer attempt at read time as well as in the
  // scheduled sweep, so the customer immediately sees its terminal state.
  const cutoff = new Date(Date.now() - RECEIPT_WINDOW_MS);
  await withSerializableRetry(async (tx) => {
    const claimed = await tx.checkoutPaymentAttempt.updateMany({
      where: {
        id: attemptId,
        userId: uid,
        provider: "BANK_TRANSFER",
        status: "CREATED",
        createdAt: { lte: cutoff },
        bankTransferSubmission: { is: null },
      },
      data: { status: "FAILED" },
    });
    if (claimed.count !== 1) return;
    await tx.adminAuditLog.create({
      data: {
        action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
        targetType: "CHECKOUT_PAYMENT_ATTEMPT",
        targetId: attemptId,
        details: { reason: "NO_RECEIPT_AFTER_15_MINUTES", orderCreated: false, stockReserved: false },
      },
    });
    await enqueueAdminNotification(tx, {
      eventKey: "BANK_TRANSFER_CHECKOUT_EXPIRED:" + attemptId,
      type: "PAYMENT_FAILED",
      title: "تلاش کارت‌به‌کارت منقضی شد",
      message: "مهلت ارسال رسید تلاش پرداخت شماره " + attemptId + " تمام شد؛ سفارش و موجودی تغییری نکردند.",
      href: "/admin/bank-transfers",
    });
  });

  // Expire an unanswered card-transfer attempt at read time as well as in the
  // scheduled sweep, so the customer immediately sees its terminal state.
  const cutoff = new Date(Date.now() - RECEIPT_WINDOW_MS);
  await withSerializableRetry(async (tx) => {
    const claimed = await tx.checkoutPaymentAttempt.updateMany({
      where: {
        id: attemptId,
        userId: uid,
        provider: "BANK_TRANSFER",
        status: "CREATED",
        createdAt: { lte: cutoff },
        bankTransferSubmission: { is: null },
      },
      data: { status: "FAILED" },
    });
    if (claimed.count !== 1) return;
    await tx.adminAuditLog.create({
      data: {
        action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
        targetType: "CHECKOUT_PAYMENT_ATTEMPT",
        targetId: attemptId,
        details: { reason: "NO_RECEIPT_AFTER_15_MINUTES", orderCreated: false, stockReserved: false },
      },
    });
    await enqueueAdminNotification(tx, {
      eventKey: "BANK_TRANSFER_CHECKOUT_EXPIRED:" + attemptId,
      type: "PAYMENT_FAILED",
      title: "تلاش کارت‌به‌کارت منقضی شد",
      message: "مهلت ارسال رسید تلاش پرداخت شماره " + attemptId + " تمام شد؛ سفارش و موجودی تغییری نکردند.",
      href: "/admin/bank-transfers",
    });
  });
  const attempt = await prisma.checkoutPaymentAttempt.findFirst({
    where: { id: attemptId, userId: uid, provider: "BANK_TRANSFER" },
    select: {
      id: true,
      status: true,
      amountRial: true,
      createdAt: true,
      verifiedAt: true,
      bankTransferBankNameSnapshot: true,
      bankTransferAccountHolderSnapshot: true,
      bankTransferCardNumberSnapshot: true,
      bankTransferSubmission: {
        select: { status: true, rejectionReason: true, createdAt: true, reviewedAt: true },
      },
      payment: {
        select: { orderId: true, order: { select: { status: true, totalAmount: true } } },
      },
    },
  });
  if (!attempt) throw fail(404, "تلاش پرداخت پیدا نشد.");
  return {
    checkoutAttemptId: attempt.id,
    paymentStatus: attempt.status,
    orderId: attempt.payment?.orderId ?? null,
    orderStatus: attempt.payment?.order?.status ?? null,
    totalAmount: attempt.payment?.order?.totalAmount ?? Math.floor(attempt.amountRial / 10),
    amountRial: attempt.amountRial,
    amountToman: Math.floor(attempt.amountRial / 10),
    bankName: attempt.bankTransferBankNameSnapshot,
    accountHolder: attempt.bankTransferAccountHolderSnapshot,
    cardNumber: attempt.bankTransferCardNumberSnapshot,
    receiptStatus: attempt.bankTransferSubmission?.status ?? null,
    rejectionReason: attempt.bankTransferSubmission?.rejectionReason ?? null,
    receiptSubmittedAt: attempt.bankTransferSubmission?.createdAt ?? null,
    reviewedAt: attempt.bankTransferSubmission?.reviewedAt ?? null,
    verifiedAt: attempt.verifiedAt,
    receiptDeadlineAt: new Date(attempt.createdAt.getTime() + RECEIPT_WINDOW_MS).toISOString(),
    requiresManualReview: attempt.status === "NEEDS_REVIEW",
  };
};

export const getBankTransferCheckoutReviewQueue = async ({ limit = 100 } = {}) => {
  const take = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  const [total, submissions] = await prisma.$transaction([
    prisma.bankTransferCheckoutSubmission.count(),
    prisma.bankTransferCheckoutSubmission.findMany({
      include: {
        checkoutAttempt: {
          include: {
            user: { select: { id: true, username: true, phone: true } },
            payment: {
              include: {
                order: {
                  select: {
                    id: true, totalAmount: true, status: true, createdAt: true,
                    user: { select: { id: true, username: true, phone: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
    }),
  ]);

  const items = submissions.map((submission) => {
    const attempt = submission.checkoutAttempt;
    const { receiptStorageKey, receiptSha256, ...safeSubmission } = submission;
    const payment = attempt.payment;
    const order = payment?.order ?? null;
    return {
      ...safeSubmission,
      id: submission.id,
      checkoutAttemptId: attempt.id,
      isCheckoutAttempt: true,
      receiptAvailable: Boolean(receiptStorageKey),
      paymentId: payment?.id ?? null,
      payment: {
        id: payment?.id ?? null,
        amountRial: attempt.amountRial,
        orderId: payment?.orderId ?? null,
        status: payment?.status ?? attempt.status,
        order: order ?? {
          id: null,
          totalAmount: Math.floor(attempt.amountRial / 10),
          status: null,
          createdAt: attempt.createdAt,
          user: attempt.user,
        },
      },
      checkoutAttempt: { id: attempt.id, status: attempt.status, createdAt: attempt.createdAt },
      createdAt: submission.createdAt,
    };
  });

  return { items, total };
};

export const getBankTransferCheckoutReceiptPath = async (submissionId) => {
  const id = positiveId(submissionId);
  if (!id) throw fail(400, "شناسه رسید معتبر نیست.");
  const submission = await prisma.bankTransferCheckoutSubmission.findUnique({
    where: { id },
    select: { receiptStorageKey: true, receiptMimeType: true, checkoutAttemptId: true },
  });
  if (!submission) throw fail(404, "رسید پیدا نشد.");
  const resolved = await resolveReceiptFile(submission.receiptStorageKey, submission.receiptMimeType);
  return { path: resolved, mimeType: submission.receiptMimeType, checkoutAttemptId: submission.checkoutAttemptId };
};

export const reviewBankTransferCheckout = async (submissionId, decision, reason, adminId) => {
  const sid = positiveId(submissionId);
  const aid = positiveId(adminId);
  if (!sid || !aid || !["APPROVE", "REJECT"].includes(decision)) throw fail(400, "اطلاعات بررسی پرداخت معتبر نیست.");
  const rejectionReason = typeof reason === "string" ? reason.trim() : "";
  if (decision === "REJECT" && (!rejectionReason || rejectionReason.length > 500)) {
    throw fail(400, "برای رد رسید، علت معتبر و حداکثر ۵۰۰ نویسه الزامی است.");
  }

  try {
    return await withSerializableRetry(async (tx) => {
      const submission = await tx.bankTransferCheckoutSubmission.findUnique({
        where: { id: sid },
        include: { checkoutAttempt: { include: { payment: { select: { id: true, orderId: true } } } } },
      });
      if (!submission) throw fail(404, "رسید پیدا نشد.");
      const attempt = submission.checkoutAttempt;

      if (submission.status === "APPROVED" && attempt.status === "PAID" && attempt.payment) {
        return { submissionId: sid, checkoutAttemptId: attempt.id, paymentStatus: "PAID", orderId: attempt.payment.orderId };
      }
      if (submission.status !== "PENDING" || attempt.provider !== "BANK_TRANSFER" || attempt.status !== "REQUESTED" || attempt.payment) {
        throw fail(409, "این رسید قبلاً بررسی شده یا تلاش پرداخت دیگر در انتظار بررسی نیست.");
      }

      if (decision === "REJECT") {
        const submissionClaim = await tx.bankTransferCheckoutSubmission.updateMany({
          where: { id: sid, status: "PENDING" },
          data: { status: "REJECTED", rejectionReason, reviewedById: aid, reviewedAt: new Date() },
        });
        if (submissionClaim.count !== 1) throw fail(409, "رسید هم‌زمان توسط مدیر دیگری بررسی شده است.");
        const attemptClaim = await tx.checkoutPaymentAttempt.updateMany({
          where: { id: attempt.id, status: "REQUESTED" },
          data: { status: "FAILED" },
        });
        if (attemptClaim.count !== 1) throw fail(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");

        await tx.adminAuditLog.create({
          data: {
            adminId: aid,
            action: "BANK_TRANSFER_REJECTED",
            targetType: "BANK_TRANSFER_CHECKOUT_SUBMISSION",
            targetId: sid,
            details: { checkoutAttemptId: attempt.id, amountRial: attempt.amountRial, rejectionReason },
          },
        });
        await enqueueAdminNotification(tx, {
          eventKey: "BANK_TRANSFER_CHECKOUT_REJECTED:" + sid + ":" + Date.now(),
          type: "PAYMENT_FAILED",
          title: "رسید کارت‌به‌کارت رد شد",
          message: "رسید تلاش پرداخت شماره " + attempt.id + " رد شد؛ مشتری می‌تواند رسید اصلاح‌شده ارسال کند.",
          href: "/admin/bank-transfers",
        });
        return { submissionId: sid, checkoutAttemptId: attempt.id, paymentStatus: "REJECTED", orderId: null };
      }

      // Claim the review before creating stock/order records. A competing admin
      // request will retry and observe the committed terminal state.
      const attemptClaim = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: attempt.id, status: "REQUESTED" },
        data: { status: "REQUESTING" },
      });
      if (attemptClaim.count !== 1) throw fail(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");

      let order;
      try {
        const snapshot = JSON.parse(decryptPaymentSecret(attempt.checkoutSnapshotEncrypted));
        order = await createPaidOrderFromCheckoutSnapshotInTransaction(tx, attempt.userId, snapshot);
      } catch (error) {
        if (Number.isInteger(error?.status) && [400, 409].includes(error.status)) {
          error.bankTransferOrderCreationFailed = true;
        }
        throw error;
      }

      const now = new Date();
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          checkoutAttemptId: attempt.id,
          provider: "BANK_TRANSFER",
          status: "PAID",
          amountRial: attempt.amountRial,
          verifiedAt: now,
          bankTransferAccountId: attempt.bankTransferAccountId,
          bankTransferBankNameSnapshot: attempt.bankTransferBankNameSnapshot,
          bankTransferAccountHolderSnapshot: attempt.bankTransferAccountHolderSnapshot,
          bankTransferCardNumberSnapshot: attempt.bankTransferCardNumberSnapshot,
        },
        select: { id: true, orderId: true },
      });
      const submissionClaim = await tx.bankTransferCheckoutSubmission.updateMany({
        where: { id: sid, status: "PENDING" },
        data: { status: "APPROVED", rejectionReason: null, reviewedById: aid, reviewedAt: now },
      });
      if (submissionClaim.count !== 1) throw fail(409, "رسید هم‌زمان توسط مدیر دیگری بررسی شده است.");
      const paidAttempt = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: attempt.id, status: "REQUESTING" },
        data: { status: "PAID", verifiedAt: now },
      });
      if (paidAttempt.count !== 1) throw fail(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");

      const orderEvent = await tx.adminNotificationOutbox.findUnique({
        where: { eventKey: "ORDER_CREATED:" + order.id },
        select: { payload: true },
      });
      if (orderEvent?.payload && typeof orderEvent.payload === "object") {
        await tx.adminNotificationOutbox.update({
          where: { eventKey: "ORDER_CREATED:" + order.id },
          data: { payload: { ...orderEvent.payload, paymentId: payment.id } },
        });
      }
      await tx.adminAuditLog.create({
        data: {
          adminId: aid,
          action: "BANK_TRANSFER_APPROVED",
          targetType: "BANK_TRANSFER_CHECKOUT_SUBMISSION",
          targetId: sid,
          orderId: order.id,
          details: { checkoutAttemptId: attempt.id, paymentId: payment.id, amountRial: attempt.amountRial },
        },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_CHECKOUT_APPROVED:" + sid,
        type: "PAYMENT_SUCCESS",
        title: "پرداخت کارت‌به‌کارت تأیید شد",
        message: "پرداخت تأیید شد و سفارش شماره " + order.id + " ثبت گردید.",
        href: "/admin/orders",
        orderId: order.id,
        paymentId: payment.id,
      });
      return { submissionId: sid, checkoutAttemptId: attempt.id, paymentId: payment.id, paymentStatus: "PAID", orderId: order.id };
    });
  } catch (error) {
    if (!error?.bankTransferOrderCreationFailed) throw error;

    return withSerializableRetry(async (tx) => {
      const submission = await tx.bankTransferCheckoutSubmission.findUnique({
        where: { id: sid },
        include: { checkoutAttempt: { include: { payment: { select: { id: true, orderId: true } } } } },
      });
      if (!submission) throw fail(404, "رسید پیدا نشد.");
      const attempt = submission.checkoutAttempt;
      if (attempt.status === "PAID" && attempt.payment) {
        return { submissionId: sid, checkoutAttemptId: attempt.id, paymentStatus: "PAID", orderId: attempt.payment.orderId };
      }
      if (submission.status !== "PENDING" || attempt.status !== "REQUESTED" || attempt.payment) {
        throw fail(409, "وضعیت رسید هم‌زمان تغییر کرده است؛ دوباره بررسی کنید.");
      }
      const now = new Date();
      const submissionClaim = await tx.bankTransferCheckoutSubmission.updateMany({
        where: { id: sid, status: "PENDING" },
        data: { status: "APPROVED", reviewedById: aid, reviewedAt: now, rejectionReason: null },
      });
      if (submissionClaim.count !== 1) throw fail(409, "رسید هم‌زمان تغییر کرده است.");
      const attemptClaim = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: attempt.id, status: "REQUESTED" },
        data: { status: "NEEDS_REVIEW", verifiedAt: now },
      });
      if (attemptClaim.count !== 1) throw fail(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");
      await tx.adminAuditLog.create({
        data: {
          adminId: aid,
          action: "BANK_TRANSFER_APPROVED",
          targetType: "BANK_TRANSFER_CHECKOUT_SUBMISSION",
          targetId: sid,
          details: {
            checkoutAttemptId: attempt.id,
            amountRial: attempt.amountRial,
            orderCreated: false,
            requiresManualRefundOrReconciliation: true,
            failureCode: error.status ?? null,
          },
        },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_CHECKOUT_NEEDS_REVIEW:" + sid,
        type: "PAYMENT_ATTENTION",
        title: "واریز کارت‌به‌کارت تأیید شد اما ثبت سفارش نیازمند بررسی است",
        message: "وجه تلاش پرداخت شماره " + attempt.id + " تأیید شده است، اما ثبت سفارش انجام نشد. پیش از هر پرداخت تازه، بازپرداخت یا تعیین‌تکلیف دستی لازم است.",
        href: "/admin/bank-transfers",
      });
      return { submissionId: sid, checkoutAttemptId: attempt.id, paymentStatus: "NEEDS_REVIEW", orderId: null };
    });
  }
};

export const expireUnsubmittedBankTransferCheckouts = async () => {
  const cutoff = new Date(Date.now() - RECEIPT_WINDOW_MS);
  const candidates = await prisma.checkoutPaymentAttempt.findMany({
    where: {
      provider: "BANK_TRANSFER",
      status: "CREATED",
      createdAt: { lte: cutoff },
      bankTransferSubmission: { is: null },
    },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 100,
  });
  let expiredCount = 0;
  for (const candidate of candidates) {
    const expired = await withSerializableRetry(async (tx) => {
      const claimed = await tx.checkoutPaymentAttempt.updateMany({
        where: {
          id: candidate.id,
          provider: "BANK_TRANSFER",
          status: "CREATED",
          createdAt: { lte: cutoff },
          bankTransferSubmission: { is: null },
        },
        data: { status: "FAILED" },
      });
      if (claimed.count !== 1) return false;
      await tx.adminAuditLog.create({
        data: {
          action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
          targetType: "CHECKOUT_PAYMENT_ATTEMPT",
          targetId: candidate.id,
          details: { reason: "NO_RECEIPT_AFTER_15_MINUTES", orderCreated: false, stockReserved: false },
        },
      });
      await enqueueAdminNotification(tx, {
        eventKey: "BANK_TRANSFER_CHECKOUT_EXPIRED:" + candidate.id,
        type: "PAYMENT_FAILED",
        title: "تلاش کارت‌به‌کارت منقضی شد",
        message: "مهلت ارسال رسید تلاش پرداخت شماره " + candidate.id + " تمام شد؛ سفارش و موجودی تغییری نکردند.",
        href: "/admin/bank-transfers",
      });
      return true;
    });
    if (expired) expiredCount += 1;
  }
  return { expiredCount };
};

export const checkoutReceiptDirectory = PRIVATE_RECEIPT_DIR;
