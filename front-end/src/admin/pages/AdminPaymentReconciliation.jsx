import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiAlertTriangle, FiRefreshCw, FiShield } from "react-icons/fi";
import {
  expireUnsentReconciliationPayment,
  expireUnsentCheckoutReconciliationAttempt,
  recordManualCheckoutRefund,
  getPaymentReconciliationQueue,
  verifyReconciliationPayment,
  verifyCheckoutReconciliationPayment,
} from "../../services/adminOrderApi";

const money = (value) => Number(value || 0).toLocaleString("fa-IR");
const dateTime = (value) => value ? new Date(value).toLocaleString("fa-IR") : "—";

const STATUS = {
  CREATED: "ایجادشده؛ ارسال‌نشده",
  REQUESTING: "ارسال درخواست؛ پاسخ نامشخص",
  REQUESTED: "در انتظار بازگشت یا تأیید",
  FAILED: "درگاه ناموفق بودن پرداخت را تأیید کرده",
  NEEDS_REVIEW: "پرداخت تأیید شده؛ ثبت سفارش نیازمند بررسی",
};

export default function AdminPaymentReconciliation() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refundReferences, setRefundReferences] = useState({});
  const [refundNotes, setRefundNotes] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getPaymentReconciliationQueue({ page: 1, pageSize: 50 });
      setItems(result.items);
    } catch (err) {
      setError(err.message || "دریافت فهرست پرداخت‌ها ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const verify = async (item) => {
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      const result = item.kind === "CHECKOUT_ATTEMPT"
        ? await verifyCheckoutReconciliationPayment(item.checkoutAttemptId)
        : await verifyReconciliationPayment(item.id);
      setNotice(result?.message || "درخواست بررسی به زرین‌پال ارسال شد.");
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err.message || "بررسی پرداخت انجام نشد.");
    } finally {
      setBusyId(null);
    }
  };

  const expire = async (item) => {
    const accepted = window.confirm("این تراکنش فقط در صورتی بسته می‌شود که مطمئن باشید اصلاً به درگاه ارسال نشده است. ادامه می‌دهید؟");
    if (!accepted) return;
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      const result = item.kind === "CHECKOUT_ATTEMPT"
        ? await expireUnsentCheckoutReconciliationAttempt(item.checkoutAttemptId)
        : await expireUnsentReconciliationPayment(item.id);
      setNotice(result?.message || "تراکنش ارسال‌نشده بسته شد.");
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err.message || "بستن تراکنش انجام نشد.");
    } finally {
      setBusyId(null);
    }
  };

  const recordRefund = async (item) => {
    const refundReference = (refundReferences[item.id] || "").trim();
    const note = (refundNotes[item.id] || "").trim();

    if (refundReference.length < 4 || note.length < 5) {
      setError("شناسه مرجع بازپرداخت و شرح تعیین‌تکلیف را کامل کنید.");
      return;
    }

    const accepted = window.confirm(
      "این عملیات پولی را بازنمی‌گرداند و فقط سابقه را ثبت می‌کند. آیا بازپرداخت واقعاً خارج از سایت انجام شده و شناسه مرجع آن را بررسی کرده‌اید؟",
    );
    if (!accepted) return;

    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      const result = await recordManualCheckoutRefund(item.checkoutAttemptId, {
        refundReference,
        note,
      });
      setNotice(result?.message || "سابقه بازپرداخت ثبت شد.");
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err.message || "ثبت سابقه بازپرداخت ناموفق بود.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section dir="rtl" className="mx-auto w-full max-w-7xl space-y-6 p-4 text-white sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black sm:text-2xl">پیگیری و تطبیق پرداخت‌ها</h1>
          <p className="mt-2 text-sm text-zinc-400">تراکنش‌های پرداخت‌نشده و نیازمند بررسی درگاه</p>
        </div>
        <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-bold text-zinc-200 hover:bg-white/10 disabled:opacity-50">
          <FiRefreshCw className={loading ? "animate-spin" : ""} /> تازه‌سازی
        </button>
      </div>

      <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.06] p-4 text-sm leading-7 text-amber-100">
        <div className="flex items-center gap-2 font-bold"><FiShield /> اصل ایمنی پرداخت</div>
        <p className="mt-1 text-amber-100/80">تراکنش «در حال ارسال» ممکن است در زرین‌پال ایجاد شده باشد، حتی اگر شناسه آن به سرور نرسیده باشد. برای این وضعیت، ارسال مجدد خودکار یا آزادسازی موجودی انجام نمی‌شود.</p>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-400/20 bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 p-3 text-sm text-emerald-200">{notice}</p>}

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center text-zinc-400">در حال دریافت تراکنش‌ها…</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center text-zinc-400">در حال حاضر پرداخت نیازمند پیگیری وجود ندارد.</div>
      ) : (
        <div className="grid gap-4">
          {items.map((item) => (
            <article key={item.id} className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#152238] to-[#0d1522] p-4 shadow-xl shadow-black/10 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-white">
                    {item.kind === "CHECKOUT_ATTEMPT"
                      ? `تلاش پرداخت #${item.checkoutAttemptId} · هنوز سفارش ایجاد نشده`
                      : `پرداخت #${item.id} · سفارش #${item.orderId}`}
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">{item.provider === "BANK_TRANSFER" ? "کارت‌به‌کارت" : "زرین‌پال"} · {STATUS[item.status] || item.status}</p>
                </div>
                <span className={`rounded-lg px-3 py-1.5 text-xs font-bold ${item.status === "REQUESTING" || item.status === "FAILED" ? "bg-amber-400/10 text-amber-200" : item.status === "REQUESTED" ? "bg-cyan-400/10 text-cyan-200" : "bg-zinc-700/40 text-zinc-300"}`}>{item.status}</span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><p className="text-xs text-zinc-500">مبلغ</p><p className="mt-1 font-bold tabular-nums">{money(item.amountRial)} ریال</p></div>
                <div><p className="text-xs text-zinc-500">زمان ایجاد</p><p className="mt-1 text-xs text-zinc-300">{dateTime(item.createdAt)}</p></div>
                <div><p className="text-xs text-zinc-500">سن تراکنش</p><p className="mt-1 font-bold">{Number(item.ageMinutes || 0).toLocaleString("fa-IR")} دقیقه</p></div>
                <div><p className="text-xs text-zinc-500">مشتری</p><p className="mt-1 text-xs text-zinc-300">{item.order?.user?.username || item.order?.user?.phone || "—"}</p></div>
                {item.refId && (
                  <div className="col-span-2 sm:col-span-4">
                    <p className="text-xs text-zinc-500">شناسه پیگیری زرین‌پال</p>
                    <p dir="ltr" className="mt-1 break-all text-sm font-bold tracking-wide text-cyan-200">{item.refId}</p>
                    {item.verifiedAt && <p className="mt-1 text-[11px] text-zinc-500">زمان تأیید: {dateTime(item.verifiedAt)}</p>}
                  </div>
                )}
              </div>

              {item.kind === "CHECKOUT_ATTEMPT" && item.status === "NEEDS_REVIEW" && (
                <div className="mt-4 rounded-xl border border-rose-400/25 bg-rose-400/[0.07] p-3 text-sm leading-7 text-rose-100">
                  <div className="flex items-center gap-2 font-bold"><FiAlertTriangle /> پرداخت تأیید شده، اما سفارش ساخته نشده است</div>
                  <p className="mt-1 text-rose-100/85">به‌دلیل مشکل موجودی یا اطلاعات سفارش، سیستم از ساخت سفارش ناقص و کسر بخشی از موجودی جلوگیری کرده است. وضعیت وجه را در زرین‌پال بررسی کنید و نتیجهٔ بازپرداخت یا تعیین‌تکلیف را با مشتری هماهنگ کنید. پرداخت مجدد انجام نشود.</p>
                  <p className="mt-2 text-xs text-rose-100/75">بازپرداخت باید ابتدا خارج از سایت انجام شود. دکمهٔ زیر فقط پس از بررسی و تکمیل واقعی بازپرداخت، سابقهٔ آن را ثبت می‌کند و هیچ درخواست مالی به درگاه ارسال نمی‌کند.</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-bold text-zinc-200">
                      شناسه مرجع بازپرداخت
                      <input
                        type="text"
                        maxLength={120}
                        value={refundReferences[item.id] || ""}
                        onChange={(event) => setRefundReferences((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))}
                        placeholder="شماره پیگیری بانکی یا مرجع بازپرداخت"
                        className="w-full rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-sm font-normal text-white outline-none focus:border-rose-300/50"
                      />
                    </label>
                    <label className="grid gap-1 text-xs font-bold text-zinc-200">
                      شرح و نتیجه بررسی
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={refundNotes[item.id] || ""}
                        onChange={(event) => setRefundNotes((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))}
                        placeholder="تاریخ و روش بازپرداخت و نتیجه هماهنگی با مشتری"
                        className="w-full resize-y rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-sm font-normal text-white outline-none focus:border-rose-300/50"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => recordRefund(item)}
                    disabled={
                      busyId === item.id ||
                      (refundReferences[item.id] || "").trim().length < 4 ||
                      (refundNotes[item.id] || "").trim().length < 5
                    }
                    className="mt-3 rounded-lg border border-rose-300/30 bg-rose-300/10 px-3 py-2 text-xs font-extrabold text-rose-100 hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busyId === item.id ? "در حال ثبت سابقه…" : "ثبت بازپرداخت انجام‌شده"}
                  </button>
                </div>
              )}

              {item.status === "FAILED" && (
                <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-sm leading-7 text-amber-100">
                  <div className="flex items-center gap-2 font-bold"><FiAlertTriangle /> نتیجهٔ ناموفق فقط برای پرداخت Sandbox تأیید شده است</div>
                  <p className="mt-1 text-amber-100/80">رکورد پرداخت بسته شده، اما سفارش هنوز در انتظار است و موجودی عمداً آزاد نشده است. سفارش را در فهرست سفارش‌ها بازبینی کنید؛ فقط پس از اطمینان از نتیجه، آن را جداگانه لغو کنید تا آزادسازی موجودی با ثبت سابقه انجام شود.</p>
                </div>
              )}

              {item.status === "REQUESTING" && (
                <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-sm leading-7 text-amber-100">
                  <div className="flex items-center gap-2 font-bold"><FiAlertTriangle /> {item.requiresManualReview ? "نیازمند پیگیری دستی" : "در انتظار پایان مهلت پاسخ"}</div>
                  <p className="mt-1 text-amber-100/80">تا دریافت تأیید قطعی از زرین‌پال، این تراکنش را دوباره ارسال یا لغو نکنید و موجودی سفارش را آزاد نکنید. با پشتیبانی درگاه، بر اساس مبلغ، زمان و اطلاعات سفارش استعلام بگیرید.</p>
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {item.kind !== "CHECKOUT_ATTEMPT" && <Link to="/admin/orders" className="rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-zinc-200 hover:bg-white/5">رفتن به فهرست سفارش‌ها</Link>}
                {item.canVerify && (
                  <button type="button" onClick={() => verify(item)} disabled={busyId === item.id} className="rounded-lg bg-cyan-400 px-3 py-2 text-xs font-extrabold text-slate-950 hover:bg-cyan-300 disabled:opacity-50">{busyId === item.id ? "در حال بررسی…" : "بررسی مجدد از زرین‌پال"}</button>
                )}
                {item.canExpireUnsent && (
                  <button type="button" onClick={() => expire(item)} disabled={busyId === item.id} className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-400/20 disabled:opacity-50">بستن پرداختِ ارسال‌نشده</button>
                )}
                {item.status === "REQUESTING" && <span className="inline-flex items-center gap-1 text-xs text-amber-200"><FiAlertTriangle /> اقدام خودکار غیرفعال است</span>}
                {item.canCancelOrder && <span className="inline-flex items-center gap-1 text-xs text-amber-200"><FiAlertTriangle /> لغو سفارش نیازمند تصمیم جداگانهٔ مدیر است</span>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
