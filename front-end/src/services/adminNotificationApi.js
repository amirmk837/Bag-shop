const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const request = async (path, options = {}, resource = "/admin/notifications") => {
  const response = await fetch(`${API_URL}${resource}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "درخواست اعلان ناموفق بود.");
  return data;
};

export const getAdminNotifications = ({ page = 1, pageSize = 20, unreadOnly = false } = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    unreadOnly: String(unreadOnly),
  });
  return request(`?${params.toString()}`);
};

export const markAdminNotificationRead = (id) =>
  request(`/${encodeURIComponent(id)}/read`, { method: "PATCH" });

export const markAllAdminNotificationsRead = () =>
  request("/read-all", { method: "POST" });

export const monitorStalePayments = () =>
  request("/monitor/stale", { method: "POST" }, "/admin/payments");
