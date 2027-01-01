const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const request = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await response.json()
    : null;

  if (!response.ok) {
    throw new Error(
      data?.message || `خطا در ارتباط با سرور (${response.status})`,
    );
  }

  return data;
};

export const getAdminOrders = async ({
  page = 1,
  pageSize = 10,
  status = "all",
  search = "",
  from = "",
  to = "",
  period = "all",
  sortBy = "createdAt",
  sortOrder = "desc",
  archiveMode = "active",
  trashMode = "active",
} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    search,
    period,
    sortBy,
    sortOrder,
    archiveMode,
    trashMode,
  });

  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (status !== "all") params.set("status", status);

  const data = await request(`${API_URL}/admin/orders?${params.toString()}`);

  if (!Array.isArray(data?.items) || !data?.pagination) {
    throw new Error("پاسخ سرور برای دریافت فهرست سفارش‌ها معتبر نیست.");
  }

  return data;
};

export const getAdminOrderDetail = async (orderId) => {
  const data = await request(
    `${API_URL}/admin/orders/${encodeURIComponent(orderId)}`,
  );

  if (!data?.order) {
    throw new Error("جزئیات سفارش در پاسخ سرور موجود نیست.");
  }

  return data.order;
};

export const updateAdminOrderStatus = async (orderId, status, reason = "", forceOverride = false) => {
  const url = `${API_URL}/admin/orders/${encodeURIComponent(orderId)}/status`;

  const response = await fetch(url, {
    method: "PATCH",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ status, reason, forceOverride }),
  });

  const data = await response.json().catch(() => null);

  console.log("Order status update:", {
    orderId,
    requestedStatus: status,
    httpStatus: response.status,
    response: data,
  });

  if (!response.ok) {
    throw new Error(
      data?.message || `خطا در ارتباط با سرور (${response.status})`,
    );
  }

  return data;
};

export const updateAdminOrderShipping = async (
  orderId,
  { shippingMethod, trackingCode },
) => {
  return request(
    `${API_URL}/admin/orders/${encodeURIComponent(orderId)}/shipping`,
    {
      method: "PATCH",
      body: JSON.stringify({ shippingMethod, trackingCode }),
    },
  );
};

export const archiveAdminOrder = async (orderId, payload) =>
  request(`${API_URL}/admin/orders/${encodeURIComponent(orderId)}/archive`, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const restoreAdminOrder = async (orderId) =>
  request(`${API_URL}/admin/orders/${encodeURIComponent(orderId)}/restore`, {
    method: "POST",
  });

export const updateAdminOrderItemInventoryReturn = async (orderId, itemId, payload) =>
  request(
    `${API_URL}/admin/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/inventory-return`,
    { method: "PATCH", body: JSON.stringify(payload) },
  );

export const resolveInventoryReturnIssue = async (issueId, payload) =>
  request(
    `${API_URL}/admin/orders/inventory-return-issues/${encodeURIComponent(issueId)}/resolve`,
    { method: "POST", body: JSON.stringify(payload) },
  );


export const softDeleteAdminOrder = async (orderId, reason) =>
  request(`${API_URL}/admin/orders/${encodeURIComponent(orderId)}/trash`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });

export const restoreAdminOrderFromTrash = async (orderId) =>
  request(`${API_URL}/admin/orders/${encodeURIComponent(orderId)}/trash/restore`, {
    method: "POST",
  });


export const getPaymentReconciliationQueue = async ({ page = 1, pageSize = 50 } = {}) => {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  const data = await request(`${API_URL}/admin/orders/payment-reconciliation?${params.toString()}`);
  if (!Array.isArray(data?.items) || !data?.pagination) {
    throw new Error("پاسخ سرور برای فهرست پیگیری پرداخت‌ها معتبر نیست.");
  }
  return data;
};

export const verifyCheckoutReconciliationPayment = async (checkoutAttemptId) =>
  request(`${API_URL}/admin/orders/payment-reconciliation/checkouts/${encodeURIComponent(checkoutAttemptId)}/verify`, { method: "POST" });

export const recordManualCheckoutRefund = async (checkoutAttemptId, payload) =>
  request(`${API_URL}/admin/orders/payment-reconciliation/checkouts/${encodeURIComponent(checkoutAttemptId)}/record-refund`, {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const verifyReconciliationPayment = async (paymentId) =>
  request(`${API_URL}/admin/orders/payment-reconciliation/${encodeURIComponent(paymentId)}/verify`, { method: "POST" });

export const expireUnsentReconciliationPayment = async (paymentId) =>
  request(`${API_URL}/admin/orders/payment-reconciliation/${encodeURIComponent(paymentId)}/expire-unsent`, { method: "POST" });

export const expireUnsentCheckoutReconciliationAttempt = async (checkoutAttemptId) =>
  request(`${API_URL}/admin/orders/payment-reconciliation/checkouts/${encodeURIComponent(checkoutAttemptId)}/expire-unsent`, { method: "POST" });
