const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/+$/, "");

const request = async (path, options = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new Error(data?.message || `درخواست ناموفق بود (${response.status})`);
  return data;
};

export const getZarinpalAvailability = async () => {
  const result = await request("/payments/availability");
  if (result?.success !== true || typeof result?.data?.zarinpalAvailable !== "boolean") {
    throw new Error("وضعیت درگاه آنلاین معتبر نیست.");
  }
  return result.data;
};

export const startPayment = async ({ shippingMethodId, idempotencyKey } = {}) => {
  const numericShippingMethodId = Number(shippingMethodId);
  if (!Number.isSafeInteger(numericShippingMethodId) || numericShippingMethodId <= 0) throw new Error("لطفاً یک روش ارسال معتبر انتخاب کنید.");
  const result = await request("/payments/start", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ shippingMethodId: numericShippingMethodId }),
  });
  const checkoutAttemptId = Number(result?.checkoutAttemptId);
  if (!Number.isSafeInteger(checkoutAttemptId) || checkoutAttemptId <= 0) throw new Error("شناسه تلاش پرداخت دریافتی از سرور معتبر نیست.");

  if (!result?.paymentUrl) {
    return {
      checkoutAttemptId,
      orderId: result?.orderId == null ? null : Number(result.orderId),
      status: result?.status || "UNKNOWN",
      paymentUrl: null,
    };
  }
  let paymentUrl;
  try { paymentUrl = new URL(result.paymentUrl); }
  catch { throw new Error("آدرس درگاه پرداخت معتبر نیست."); }
  if (paymentUrl.protocol !== "https:") throw new Error("آدرس درگاه پرداخت باید امن باشد.");
  return { checkoutAttemptId, orderId: result?.orderId ?? null, status: result.status, paymentUrl: paymentUrl.toString() };
};

export const getCheckoutPaymentStatus = async (checkoutAttemptId) => {
  const id = Number(checkoutAttemptId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("شناسه تلاش پرداخت معتبر نیست.");
  const result = await request(`/payments/checkouts/${id}/status`);
  if (!result?.data) throw new Error("پاسخ وضعیت پرداخت معتبر نیست.");
  return result.data;
};

export const getPaymentStatus = async (orderId) => {
  const id = Number(orderId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("شماره سفارش معتبر نیست.");
  const result = await request(`/payments/orders/${id}/status`);
  if (!result?.data) throw new Error("پاسخ وضعیت پرداخت معتبر نیست.");
  return result.data;
};

export const getBankTransferAccounts = async () => {
  const result = await request("/bank-transfers/accounts");
  return Array.isArray(result?.items) ? result.items : [];
};

export const startBankTransfer = async ({ shippingMethodId, accountId, idempotencyKey } = {}) => {
  const id = Number(shippingMethodId);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("لطفاً یک روش ارسال معتبر انتخاب کنید.");
  const result = await request("/bank-transfers/start", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ shippingMethodId: id, accountId: Number(accountId) }),
  });
  const checkoutAttemptId = Number(result?.data?.checkoutAttemptId);
  if (!Number.isSafeInteger(checkoutAttemptId) || checkoutAttemptId <= 0) throw new Error("شناسه تلاش پرداخت کارت‌به‌کارت معتبر نیست.");
  return result.data;
};

export const getBankTransferCheckoutStatus = async (checkoutAttemptId) => {
  const id = Number(checkoutAttemptId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("شناسه تلاش پرداخت معتبر نیست.");
  const result = await request(`/bank-transfers/checkouts/${id}/status`);
  if (!result?.data) throw new Error("پاسخ وضعیت پرداخت معتبر نیست.");
  return result.data;
};

export const submitBankTransferCheckoutReceipt = async (checkoutAttemptId, receipt, note = "") => {
  const id = Number(checkoutAttemptId);
  if (!Number.isSafeInteger(id) || id <= 0 || !(receipt instanceof File)) throw new Error("تصویر رسید معتبر انتخاب نشده است.");
  if (receipt.size > 5 * 1024 * 1024) throw new Error("حجم رسید نباید بیشتر از ۵ مگابایت باشد.");
  const formData = new FormData();
  formData.append("receipt", receipt);
  formData.append("note", note);
  const response = await fetch(`${API_URL}/bank-transfers/checkouts/${id}/receipt`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
    body: formData,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || "ثبت رسید پرداخت ناموفق بود.");
  return data?.data;
};

export const submitBankTransferReceipt = async (paymentId, receipt, note = "") => {
  const id = Number(paymentId);
  if (!Number.isSafeInteger(id) || id < 1 || !(receipt instanceof File)) throw new Error("تصویر رسید معتبر انتخاب نشده است.");
  const formData = new FormData();
  formData.append("receipt", receipt);
  formData.append("note", note);
  const response = await fetch(`${API_URL}/bank-transfers/payments/${id}/receipt`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
    body: formData,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || "ثبت رسید پرداخت ناموفق بود.");
  return data?.data;
};

export const getBankTransferSettings = async () => {
  const result = await request("/bank-transfers/settings");
  return typeof result?.data?.reviewHoursText === "string" ? result.data.reviewHoursText : "رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.";
};
