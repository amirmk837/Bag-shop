const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const request = async (path, options = {}) => {
  const response = await fetch(`${API_URL}/admin/notifications${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || "ارتباط با سرویس اعلان‌ها ناموفق بود.");
  return data;
};

export const getAdminNotifications = (limit = 20) =>
  request(`?limit=${encodeURIComponent(limit)}`);

export const markAdminNotificationRead = (id) =>
  request(`/${encodeURIComponent(id)}/read`, { method: "PATCH" });

export const markAllAdminNotificationsRead = () =>
  request("/read-all", { method: "PATCH" });
