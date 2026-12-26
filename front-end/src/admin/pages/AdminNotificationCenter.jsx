import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiBell, FiCheck, FiRefreshCw, FiAlertTriangle } from "react-icons/fi";
import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  monitorStalePayments,
} from "../../services/adminNotificationApi";

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "تاریخ نامشخص" : date.toLocaleString("fa-IR");
};

const AdminNotificationCenter = () => {
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ totalPages: 0, total: 0 });
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [monitoring, setMonitoring] = useState(false);
  const [monitorResult, setMonitorResult] = useState(null);
  const [error, setError] = useState("");
  const loadInFlight = useRef(false);
  const loadSequence = useRef(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (silent && loadInFlight.current) return;
    loadInFlight.current = true;
    const requestId = ++loadSequence.current;
    try {
      if (!silent) {
        setLoading(true);
        setError("");
      }
      const result = await getAdminNotifications({ page, pageSize: 20, unreadOnly });
      if (requestId !== loadSequence.current) return;
      setItems(result.items || []);
      setUnreadCount(Number(result.unreadCount) || 0);
      setPagination(result.pagination || { totalPages: 0, total: 0 });
    } catch (err) {
      if (requestId === loadSequence.current && !silent) {
        setError(err.message || "دریافت اعلان‌ها ناموفق بود.");
      }
    } finally {
      if (requestId === loadSequence.current) {
        loadInFlight.current = false;
        if (!silent) setLoading(false);
      }
    }
  }, [page, unreadOnly]);

  useEffect(() => {
    void load();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") void load({ silent: true });
    }, 30_000);
    return () => window.clearInterval(intervalId);
  }, [load]);

  const runPaymentMonitor = async () => {
    if (monitoring || busyId !== null) return;
    setMonitoring(true);
    setMonitorResult(null);
    setError("");
    try {
      const result = await monitorStalePayments();
      setMonitorResult(result);
      await load();
    } catch (err) {
      setError(err.message || "پایش تراکنش‌های معلق ناموفق بود.");
    } finally {
      setMonitoring(false);
    }
  };

  const markRead = async (id) => {
    if (busyId !== null) return;
    setBusyId(id);
    try {
      await markAdminNotificationRead(id);
      setItems((current) => current.map((item) =>
        item.id === id ? { ...item, readAt: new Date().toISOString() } : item
      ));
      setUnreadCount((current) => Math.max(0, current - 1));
    } catch (err) {
      setError(err.message || "ثبت وضعیت اعلان ناموفق بود.");
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    if (!unreadCount || busyId !== null) return;
    setBusyId("all");
    try {
      await markAllAdminNotificationsRead();
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
      setUnreadCount(0);
    } catch (err) {
      setError(err.message || "به‌روزرسانی اعلان‌ها ناموفق بود.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section dir="rtl" className="space-y-4 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">مرکز اعلان‌ها</h1>
          <p className="mt-1 text-sm text-zinc-400">رویدادهای سفارش و پرداخت فروشگاه</p>
          <p className="mt-1 text-xs text-emerald-300/80">پایش خودکار پرداخت‌های معلق هر ۵ دقیقه اجرا می‌شود؛ بررسی دستی نیز در دسترس است.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-xs text-cyan-200">
            {unreadCount.toLocaleString("fa-IR")} اعلان خوانده‌نشده
          </span>
          <button type="button" onClick={() => void runPaymentMonitor()} disabled={monitoring || busyId !== null} className="inline-flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-200 hover:bg-amber-400/15 disabled:opacity-50">
            <FiAlertTriangle className={monitoring ? "animate-pulse" : ""} /> {monitoring ? "در حال پایش پرداخت‌ها…" : "بررسی پرداخت‌های معلق"}
          </button>
          <button type="button" onClick={() => void load()} disabled={loading || monitoring} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-50">
            <FiRefreshCw className={loading ? "animate-spin" : ""} /> تازه‌سازی
          </button>
          <button type="button" onClick={() => void markAllRead()} disabled={!unreadCount || busyId !== null} className="inline-flex items-center gap-2 rounded-lg bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-400/20 disabled:opacity-40">
            <FiCheck /> خواندن همه
          </button>
        </div>
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={() => { setPage(1); setUnreadOnly(false); }} className={`rounded-lg px-3 py-2 text-xs ${!unreadOnly ? "bg-cyan-400/15 text-cyan-200" : "bg-white/5 text-zinc-400"}`}>همه</button>
        <button type="button" onClick={() => { setPage(1); setUnreadOnly(true); }} className={`rounded-lg px-3 py-2 text-xs ${unreadOnly ? "bg-cyan-400/15 text-cyan-200" : "bg-white/5 text-zinc-400"}`}>خوانده‌نشده‌ها</button>
      </div>

      {monitorResult && <p role="status" className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100">پایش انجام شد: {Number(monitorResult.scannedCount || 0).toLocaleString("fa-IR")} تراکنش بررسی شد، {Number(monitorResult.staleCount || 0).toLocaleString("fa-IR")} مورد معلق شناسایی شد و {Number(monitorResult.newlyNotifiedCount || 0).toLocaleString("fa-IR")} اعلان جدید ثبت شد. هیچ وضعیت سفارش، پرداخت یا موجودی تغییر نکرد.</p>}
      {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error}</p>}
      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151923]">
        {loading ? <p className="p-8 text-center text-sm text-zinc-400">در حال دریافت اعلان‌ها…</p>
          : items.length === 0 ? <div className="p-10 text-center text-zinc-500"><FiBell className="mx-auto mb-3" size={24} /><p>اعلانی برای نمایش وجود ندارد.</p></div>
          : <ul className="divide-y divide-white/[0.06]">
            {items.map((item) => (
              <li key={item.id} className={`flex flex-wrap items-start gap-3 p-4 ${item.readAt ? "opacity-70" : "bg-cyan-400/[0.025]"}`}>
                <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${item.readAt ? "bg-zinc-600" : "bg-cyan-300"}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-zinc-100">{item.title}</h2>
                    {!item.readAt && <span className="rounded-md bg-cyan-400/10 px-2 py-0.5 text-[10px] text-cyan-200">جدید</span>}
                  </div>
                  <p className="mt-1 text-sm leading-6 text-zinc-300">{item.message}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                    <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
                    {item.orderId && <Link className="text-cyan-300 hover:text-cyan-200" to={`/admin/orders?orderId=${encodeURIComponent(item.orderId)}`}>مشاهده سفارش #{Number(item.orderId).toLocaleString("fa-IR")}</Link>}
                  </div>
                </div>
                {!item.readAt && <button type="button" onClick={() => void markRead(item.id)} disabled={busyId !== null} className="shrink-0 rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 hover:border-cyan-400/30 hover:text-cyan-200 disabled:opacity-50">خواندم</button>}
              </li>
            ))}
          </ul>}
      </div>
      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>{Number(pagination.total || 0).toLocaleString("fa-IR")} اعلان</span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((v) => v - 1)} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-30">قبلی</button>
          <span>{page.toLocaleString("fa-IR")} از {Math.max(1, pagination.totalPages || 1).toLocaleString("fa-IR")}</span>
          <button type="button" disabled={page >= (pagination.totalPages || 1) || loading} onClick={() => setPage((v) => v + 1)} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-30">بعدی</button>
        </div>
      </div>
    </section>
  );
};

export default AdminNotificationCenter;
