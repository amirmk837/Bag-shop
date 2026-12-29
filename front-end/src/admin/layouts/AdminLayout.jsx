import { Link, NavLink, useLocation } from "react-router-dom";
import { FiExternalLink, FiBell, FiCheck } from "react-icons/fi";
import BackPage from "../../components/BackPage";
import { useCallback, useEffect, useState } from "react";
import { getAdminFeedbackSummary } from "../../services/feedbackApi";
import ThemeToggle from "../../components/ThemeToggle";
import { useSiteSettings } from "../../context/useSiteSettings";
import { useAuth } from "../../context/useAuth";
import { getAdminOrders } from "../../services/adminOrderApi";
import { getAdminNotifications, markAdminNotificationRead, markAllAdminNotificationsRead } from "../../services/adminNotificationApi";

const navItems = [
  { label: "داشبورد", to: "/admin" },
  { label: "محصولات", to: "/admin/products" },
  { label: "تخفیف‌ها", to: "/admin/discounts" },
  { label: "بنرها", to: "/admin/banners" },
  { label: "سفارش‌ها", to: "/admin/orders", badgeKey: "pendingOrders" },
  { label: "پیگیری پرداخت‌ها", to: "/admin/payment-reconciliation" },
  {
    label: "نظرات و پرسش‌ها",
    to: "/admin/product-comments",
    badgeKey: "pendingComments",
  },
  {
    label: "پشتیبانی مشتریان",
    to: "/admin/support",
    badgeKey: "unansweredTickets",
  },
  { label: "دسته‌بندی‌ها", to: "/admin/categories" },
  { label: "کاربران", to: "/admin/users" },
  { label: "مدیریت مدیران", to: "/admin/administrators" },
  { label: "بازدیدکنندگان و آمار", to: "/admin/analytics" },
  { label: "تنظیمات ظاهری سایت", to: "/admin/site-settings" },
  { label: "صفحه درباره ما", to: "/admin/about" },
  { label: "پرسش‌های متداول", to: "/admin/faq" },
  { label: "شبکه‌های اجتماعی", to: "/admin/social-links" },
  { label: "تنظیمات پرداخت", to: "/admin/payment-settings" },
  { label: "مدیریت کارت‌به‌کارت", to: "/admin/bank-transfers" },
  { label: "تنظیمات ارسال", to: "/admin/shipping-methods" },
  { label: "نمادهای اعتماد فوتر", to: "/admin/footer-trust-badges" },
];

const NAV_PERMISSION_BY_PATH = {
  "/admin": "VIEW_ANALYTICS",
  "/admin/products": "MANAGE_PRODUCTS",
  "/admin/discounts": "MANAGE_PRODUCTS",
  "/admin/banners": "MANAGE_BANNERS",
  "/admin/orders": "VIEW_ORDERS",
  "/admin/payment-reconciliation": "RECONCILE_PAYMENTS",
  "/admin/product-comments": "MODERATE_COMMENTS",
  "/admin/support": "MANAGE_SUPPORT",
  "/admin/categories": "MANAGE_CATEGORIES",
  "/admin/users": "VIEW_CUSTOMERS",
  "/admin/analytics": "VIEW_ANALYTICS",
  "/admin/site-settings": "MANAGE_SITE_SETTINGS",
  "/admin/about": "MANAGE_CONTENT",
  "/admin/faq": "MANAGE_CONTENT",
  "/admin/social-links": "MANAGE_SOCIAL_LINKS",
  "/admin/bank-transfers": "RECONCILE_PAYMENTS",
  "/admin/shipping-methods": "MANAGE_SHIPPING_SETTINGS",
  "/admin/footer-trust-badges": "MANAGE_CONTENT",
};

const linkClass = ({ isActive }) =>
  [
    "inline-flex shrink-0 items-center rounded-lg px-3 py-2 text-xs font-medium transition sm:text-sm",
    isActive
      ? "bg-cyan-400/10 text-cyan-200 ring-1 ring-inset ring-cyan-400/20"
      : "text-zinc-400 hover:bg-white/[0.05] hover:text-white",
  ].join(" ");

const AdminLayout = ({ children }) => {
  const location = useLocation();
  const { user } = useAuth();
  const { siteSettings: site } = useSiteSettings();
  const visibleNavItems = navItems.filter((item) => user?.role === "ADMIN" || Boolean(NAV_PERMISSION_BY_PATH[item.to] && user?.permissions?.includes(NAV_PERMISSION_BY_PATH[item.to])));
  const isDashboard = location.pathname === "/admin";
  const canViewOrders = user?.role === "ADMIN" || user?.permissions?.includes("VIEW_ORDERS");
  const [summary, setSummary] = useState({});
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const canViewNotifications = user?.role === "ADMIN" || user?.permissions?.includes("VIEW_ORDERS") || user?.permissions?.includes("RECONCILE_PAYMENTS") || user?.permissions?.includes("MANAGE_SUPPORT");
  const canReconcilePayments = user?.role === "ADMIN" || user?.permissions?.includes("RECONCILE_PAYMENTS");

  const loadNotifications = useCallback(async () => {
    if (!canViewNotifications) return;
    try {
      const result = await getAdminNotifications(20);
      setNotifications(Array.isArray(result?.items) ? result.items : []);
      setUnreadNotifications(Number(result?.unreadCount || 0));
    } catch {
      // Notification polling must not interrupt the admin workspace.
    }
  }, [canViewNotifications]);

  const handleNotificationRead = async (item) => {
    if (!item.readAt) {
      try {
        await markAdminNotificationRead(item.id);
        setNotifications((current) => current.map((entry) => entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry));
        setUnreadNotifications((count) => Math.max(0, count - 1));
      } catch { return; }
    }
    setNotificationsOpen(false);
  };

  const handleReadAllNotifications = async () => {
    try {
      await markAllAdminNotificationsRead();
      const now = new Date().toISOString();
      setNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt || now })));
      setUnreadNotifications(0);
    } catch { /* keep current state and allow retry */ }
  };

  useEffect(() => {
    let active = true;
    const loadSummary = async () => {
      const [feedbackResult, ordersResult] = await Promise.allSettled([
        getAdminFeedbackSummary(),
        canViewOrders
          ? getAdminOrders({ page: 1, pageSize: 1, status: "PENDING" })
          : Promise.resolve(null),
      ]);

      if (!active) return;
      const feedback = feedbackResult.status === "fulfilled" ? feedbackResult.value || {} : {};
      const pendingOrders = ordersResult.status === "fulfilled"
        ? Number(ordersResult.value?.pagination?.total || 0)
        : 0;
      setSummary({ ...feedback, pendingOrders });
    };

    void loadSummary();
    const timer = window.setInterval(loadSummary, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [canViewOrders]);

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(loadNotifications, 15000);
    return () => window.clearInterval(timer);
  }, [loadNotifications]);

  const renderBadge = (item) => {
    const count = Number(summary[item.badgeKey] || 0);
    return item.badgeKey && count > 0 ? (
      <span className="mr-auto rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold tabular-nums text-rose-300">
        {count > 99 ? "۹۹+" : count.toLocaleString("fa-IR")}
      </span>
    ) : null;
  };

  return (
    <div
      className="admin-theme-scope admin-layout-shell min-h-screen overflow-x-clip bg-[#0d1119] text-white"
      dir="rtl"
    >
      <header className="admin-header-shell sticky top-0 z-40 border-b border-white/[0.07] bg-[#111722]/95 shadow-lg shadow-black/10 backdrop-blur">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-3 py-2 sm:px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-300/20 bg-gradient-to-br from-cyan-300/15 via-sky-400/10 to-violet-400/15 shadow-[0_0_24px_rgba(34,211,238,0.10)] sm:h-12 sm:w-12">
              <img
                src={site?.logoUrl ? `${(import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "")}${site.logoUrl}` : "/images/brand-logo.svg"}
                alt={site?.storeName ? `لوگوی ${site.storeName}` : "لوگوی Persoona"}
                className="h-8 w-8 object-contain sm:h-10 sm:w-10"
              />
            </span>
            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-tight sm:text-base">
                پنل مدیریت
              </h1>
              <p className="hidden text-[10px] text-zinc-500 sm:block">
                Persoona
              </p>
            </div>
            {!isDashboard && <BackPage fallback="/admin" />}
          </div>

          <div className="flex shrink-0 items-center gap-2">
          {canViewNotifications && (
            <div className="relative">
              <button type="button" onClick={() => setNotificationsOpen((open) => !open)} aria-label="اعلان‌های مدیریت" aria-expanded={notificationsOpen} className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-200 transition hover:border-cyan-300/30 hover:bg-cyan-300/10">
                <FiBell size={18} />
                {unreadNotifications > 0 && <span className="absolute -left-1 -top-1 min-w-5 rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-5 text-white">{unreadNotifications > 99 ? "۹۹+" : unreadNotifications.toLocaleString("fa-IR")}</span>}
              </button>
              {notificationsOpen && (
                <div className="absolute left-0 top-12 z-50 w-[min(90vw,360px)] overflow-hidden rounded-2xl border border-white/10 bg-[#151d2a] shadow-2xl shadow-black/40">
                  <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
                    <span className="text-sm font-bold text-white">اعلان‌ها</span>
                    {unreadNotifications > 0 && <button type="button" onClick={handleReadAllNotifications} className="text-xs text-cyan-300 hover:text-cyan-200">خواندن همه</button>}
                  </div>
                  <div className="max-h-[min(65vh,420px)] overflow-y-auto">
                    {notifications.length === 0 ? <p className="px-4 py-8 text-center text-xs text-zinc-500">اعلان جدیدی وجود ندارد.</p> : notifications.map((item) => (
                      <div key={item.id} className={`border-b border-white/[0.05] px-4 py-3 ${item.readAt ? "opacity-60" : "bg-cyan-300/[0.04]"}`}>
                        <div className="flex items-start gap-2">
                          <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${item.readAt ? "bg-zinc-600" : "bg-cyan-300"}`} />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-zinc-100">{item.title}</p>
                            <p className="mt-1 text-xs leading-6 text-zinc-400">{item.message}</p>
                            <div className="mt-2 flex items-center justify-between gap-2">
                              {item.href ? <Link to={(item.href.startsWith("/admin/payment-reconciliation") || item.href.startsWith("/admin/bank-transfers")) && !canReconcilePayments ? "/admin/orders" : item.href} onClick={() => handleNotificationRead(item)} className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200">مشاهده جزئیات</Link> : <span />}
                              {!item.readAt && <button type="button" onClick={() => handleNotificationRead(item)} className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white"><FiCheck size={12} /> خواندم</button>}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <ThemeToggle />
          <Link
            to="/"
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-400/20"
          >
            <FiExternalLink size={14} />
            مشاهده فروشگاه
          </Link>
          </div>
        </div>

        <nav
          aria-label="منوی پنل مدیریت"
          className="flex gap-1 overflow-x-auto border-t border-white/[0.05] px-2 py-2 md:hidden"
        >
          {visibleNavItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/admin"}
              className={linkClass}
            >
              <span>{item.label}</span>
              {renderBadge(item)}
            </NavLink>
          ))}
        </nav>
      </header>

      <div className="flex min-h-[calc(100vh-57px)]">
        <aside className="admin-sidebar-shell hidden w-56 shrink-0 border-l border-white/[0.06] bg-[#111722] p-3 lg:sticky lg:top-[57px] lg:block lg:h-[calc(100vh-57px)] lg:w-60">
          <nav aria-label="منوی پنل مدیریت" className="space-y-1">
            {visibleNavItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/admin"}
                className={({ isActive }) =>
                  [
                    "flex w-full items-center rounded-lg px-3 py-2.5 text-sm transition",
                    isActive
                      ? "bg-cyan-400/10 font-semibold text-cyan-200 ring-1 ring-inset ring-cyan-400/20"
                      : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100",
                  ].join(" ")
                }
              >
                <span>{item.label}</span>
                {renderBadge(item)}
              </NavLink>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 w-full flex-1 p-3 sm:p-4 lg:p-5">
          <div className="admin-content-surface mx-auto w-full max-w-[1600px] min-w-0">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
