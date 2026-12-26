import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiAlertCircle, FiCheckCircle, FiRefreshCw, FiShield } from "react-icons/fi";
import {
  expireUnsentAdminPayment,
  getPaymentReconciliationQueue,
  reconcileAdminPayment,
} from "../../services/adminOrderApi";

const STATUS_LABELS = {
  CREATED: "ایجادشده؛ ارسال‌نشده",
  REQUESTING: "ارسال درخواست؛ نتیجه نامشخص",
  REQUESTED: "منتظر تأیید درگاه",
};

const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "نامشخص" : date.toLocaleString("fa-IR");
};

const formatRial = (value) =>
  `${Number(value || 0).toLocaleString("fa-IR")} ریال`;

const AdminPaymentReconciliation = () => {
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const result = await getPaymentReconciliationQueue({ page, pageSize: 20 });
      setItems(result.items);
      setPagination(result.pagination);
    } catch (err) {
      setError(err.message || "دریافت صف پرداخت‌ها ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { void load(); }, [load]);

  const verifyPayment = async (payment) => {
    if (busyId !== null) return;
    setBusyId(payment.id);
    setError("");
    setNotice("");
    try {
      const result = await reconcileAdminPayment(payment.id);
      setNotice(result.message || `وضعیت پرداخت سفارش ${payment.orderId} بررسی شد.`);
      await load();
    } catch (err) {
      setError(err.message || "تأیید مجدد پرداخت ناموفق بود؛ وضعیت سفارش حفظ شده است.");
    } finally {
      setBusyId(null);
    }
  };

  const expirePayment = async (payment) => {
    if (busyId !== null || !payment.canExpireUnsent) return;
    const confirmed = window.confirm(
      `تراکنش ${payment.id} برای سفارش ${payment.orderId} هنوز به درگاه ارسال نشده و حداقل ۱۵ دقیقه از ایجاد آن گذشته است. با بستن تراکنش، سفارش لغو و موجودی آزاد می‌شود. ادامه می‌دهید؟`
    );
    if (!confirmed) return;

    setBusyId(payment.id);
    setError("");
    setNotice("");
    try {
      const result = await expireUnsentAdminPayment(payment.id);
      setNotice(result.message || `تراکنش سفارش ${payment.orderId} بسته شد و موجودی آزاد شد.`);
      await load();
    } catch (err) {
      setError(err.message || "بستن تراکنش ناموفق بود؛ هیچ تغییری ثبت نشد.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section dir="rtl" className="space-y-5 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">تعیین‌تکلیف پرداخت‌ها</h1>
          <p className="mt-1 text-sm text-zinc-400">تراکنش‌های باز سفارش‌های در انتظار پرداخت؛ بدون تغییر خودکار وضعیت یا موجودی</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            {Number(pagination.total || 0).toLocaleString("fa-IR")} تراکنش باز
          </span>
          <button type="button" onClick={() => void load()} disabled={loading || busyId !== null} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs hover:bg-white/5 disabled:opacity-50">
            <FiRefreshCw className={loading ? "animate-spin" : ""} /> تازه‌سازی
          </button>
        </div>
      </header>

      <div className="flex items-start gap-3 rounded-xl border border-cyan-400/15 bg-cyan-400/[0.06] p-4 text-sm leading-6 text-cyan-100">
        <FiShield className="mt-1 shrink-0" />
        <p>پرداخت‌های دارای شناسه درگاه فقط با Verify زرین‌پال بررسی می‌شوند. تراکنش‌های REQUESTING که نتیجه ارسال آن‌ها نامشخص است از این صفحه قابل بستن نیستند. آزادسازی موجودی فقط برای CREATED بدون شناسه درگاه و پس از ۱۵ دقیقه، با تأیید مدیر انجام می‌شود.</p>
      </div>

      {notice && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-3 text-sm text-emerald-200">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error}</p>}

      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#151923]">
        {loading ? <p className="p-10 text-center text-sm text-zinc-400">در حال دریافت تراکنش‌ها…</p>
          : items.length === 0 ? <div className="p-12 text-center text-zinc-400"><FiCheckCircle className="mx-auto mb-3 text-emerald-300" size={26} /><p>تراکنش باز نیازمند بررسی وجود ندارد.</p></div>
          : <div className="divide-y divide-white/[0.06]">
            {items.map((payment) => (
              <article key={payment.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-bold">تراکنش #{Number(payment.id).toLocaleString("fa-IR")}</h2>
                      <span className="rounded-md bg-amber-400/10 px-2 py-1 text-[11px] text-amber-200">{STATUS_LABELS[payment.status] || payment.status}</span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">سفارش #{Number(payment.orderId).toLocaleString("fa-IR")} · {payment.order?.user?.username || "کاربر نامشخص"}</p>
                  </div>
                  <strong className="text-sm text-zinc-100">{formatRial(payment.amountRial)}</strong>
                </div>

                <div className="grid gap-2 text-xs text-zinc-400 sm:grid-cols-3">
                  <p>ایجاد: {formatDate(payment.createdAt)}</p>
                  <p>آخرین تغییر: {formatDate(payment.updatedAt)}</p>
                  <p>شناسه درگاه: {payment.hasAuthority ? "ثبت شده" : "ثبت نشده"}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <FiAlertCircle />
                    {payment.reconciliationHint === "NOT_SENT_TO_GATEWAY_YET"
                      ? "ارسال به درگاه آغاز نشده است."
                      : payment.reconciliationHint === "REQUEST_RESULT_UNKNOWN_NO_AUTHORITY_SAVED"
                        ? "نتیجه درخواست درگاه نامشخص است؛ بررسی دستی لازم است."
                        : "از درگاه استعلام Verify انجام دهید."}
                    <Link className="text-cyan-300 hover:text-cyan-200" to={`/admin/orders?orderId=${encodeURIComponent(payment.orderId)}`}>جزئیات سفارش</Link>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {payment.status === "REQUESTED" && payment.hasAuthority && (
                      <button type="button" onClick={() => void verifyPayment(payment)} disabled={busyId !== null} className="rounded-lg border border-cyan-400/25 bg-cyan-400/10 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-400/15 disabled:opacity-50">
                        {busyId === payment.id ? "در حال استعلام…" : "استعلام مجدد از زرین‌پال"}
                      </button>
                    )}
                    {payment.canExpireUnsent && (
                      <button type="button" onClick={() => void expirePayment(payment)} disabled={busyId !== null} className="rounded-lg border border-red-400/25 bg-red-400/10 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-400/15 disabled:opacity-50">
                        {busyId === payment.id ? "در حال بستن…" : "بستن تراکنش ارسال‌نشده"}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>}
      </div>

      <footer className="flex items-center justify-between text-xs text-zinc-500">
        <span>{Number(pagination.total || 0).toLocaleString("fa-IR")} تراکنش</span>
        <div className="flex items-center gap-2">
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-30">قبلی</button>
          <span>{page.toLocaleString("fa-IR")} از {Math.max(1, pagination.totalPages || 1).toLocaleString("fa-IR")}</span>
          <button type="button" disabled={page >= (pagination.totalPages || 1) || loading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-white/10 px-3 py-2 disabled:opacity-30">بعدی</button>
        </div>
      </footer>
    </section>
  );
};

export default AdminPaymentReconciliation;
