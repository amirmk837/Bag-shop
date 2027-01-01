import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiAlertCircle, FiCheckCircle, FiClock, FiRefreshCw, FiShoppingBag } from "react-icons/fi";
import { getPaymentStatus, getCheckoutPaymentStatus } from "../../services/paymentApi";

const formatPrice = (value) => Number(value || 0).toLocaleString("fa-IR");

const PaymentResult = () => {
  const [searchParams] = useSearchParams();
  const orderId = Number(searchParams.get("orderId"));
  const checkoutAttemptId = Number(searchParams.get("checkoutId"));
  const callbackStatus = searchParams.get("status");
  const hasValidCheckoutId = Number.isSafeInteger(checkoutAttemptId) && checkoutAttemptId > 0;

  const [payment, setPayment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const hasValidOrderId = Number.isSafeInteger(orderId) && orderId > 0;

  const loadStatus = useCallback(async (silent = false) => {
    if (!hasValidCheckoutId && !hasValidOrderId) {
      setError("شناسه پرداخت در آدرس وجود ندارد یا معتبر نیست. برای پیگیری از بخش سفارش‌های حساب کاربری اقدام کنید.");
      if (!silent) setLoading(false);
      return;
    }
    try {
      if (!silent) setLoading(true);
      setError("");
      const current = hasValidCheckoutId
        ? await getCheckoutPaymentStatus(checkoutAttemptId)
        : await getPaymentStatus(orderId);
      setPayment(current);
    } catch (requestError) {
      setError(requestError.message || "دریافت وضعیت پرداخت ناموفق بود. اتصال اینترنت را بررسی و دوباره تلاش کنید.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [hasValidCheckoutId, checkoutAttemptId, hasValidOrderId, orderId]);

  useEffect(() => {
    void Promise.resolve().then(loadStatus);
  }, [loadStatus]);

  useEffect(() => {
    const currentStatus = payment?.paymentStatus ?? "REQUESTED";
    if (!hasValidCheckoutId || !["CREATED", "REQUESTING", "REQUESTED"].includes(currentStatus)) return undefined;
    const timer = window.setInterval(() => { void loadStatus(true); }, 2500);
    return () => window.clearInterval(timer);
  }, [hasValidCheckoutId, payment?.paymentStatus, loadStatus]);

  const isPaid = payment?.paymentStatus === "PAID" && payment?.orderStatus === "PAID";
  const isRefunded = payment?.paymentStatus === "REFUNDED";
  const needsManualReview = payment?.paymentStatus === "NEEDS_REVIEW";
  const isFailed =
    ["FAILED", "CANCELLED", "REJECTED"].includes(payment?.paymentStatus) ||
    payment?.orderStatus === "CANCELLED";

  useEffect(() => {
    if (!isFailed && !isRefunded) return;
    try {
      window.sessionStorage.removeItem("persoona.checkout.idempotency.v1");
    } catch {
      // The next checkout will generate a new in-memory key if storage is unavailable.
    }
  }, [isFailed, isRefunded]);

  const paymentStatusLabel = isPaid
    ? "پرداخت‌شده"
    : isRefunded
      ? "بازپرداخت ثبت شده"
      : needsManualReview
      ? "نیازمند پیگیری مدیریت"
      : payment?.paymentStatus === "CANCELLED" || payment?.orderStatus === "CANCELLED"
        ? "لغوشده"
        : payment?.paymentStatus === "FAILED"
          ? "ناموفق"
          : payment?.paymentStatus === "REJECTED"
            ? "ردشده"
            : payment?.paymentStatus === "REQUESTING"
              ? "در حال ارسال به درگاه"
              : payment?.paymentStatus === "REQUESTED"
                ? "در انتظار تأیید درگاه"
                : payment?.paymentStatus === "UNDER_REVIEW"
                  ? "در انتظار بررسی"
                  : "در انتظار تأیید";

  const heading = loading
    ? "در حال بررسی پرداخت"
    : error
      ? "دریافت وضعیت پرداخت انجام نشد"
      : isPaid
        ? "پرداخت با موفقیت تأیید شد"
        : isRefunded
          ? "بازپرداخت وجه توسط مدیریت تأیید و ثبت شده است"
          : needsManualReview
          ? "پرداخت تأیید شد و نیازمند پیگیری است"
          : isFailed
            ? "پرداخت تکمیل نشده است"
            : "وضعیت پرداخت هنوز نهایی نیست";

  const description = loading
    ? "در حال دریافت آخرین اطلاعات پرداخت از سرور هستیم."
    : error
      ? error
      : isPaid
        ? "پرداخت شما با موفقیت ثبت شده است. می‌توانید به فروشگاه بازگردید."
        : isRefunded
          ? "مدیریت فروشگاه بازپرداخت را خارج از سایت انجام داده و سابقه آن را ثبت کرده است. برای جزئیات بیشتر با پشتیبانی تماس بگیرید."
          : needsManualReview
          ? "درگاه پرداخت را تأیید کرده است، اما ثبت سفارش به‌دلیل نیاز به بررسی موجودی یا اطلاعات سفارش نهایی نشده است. لطفاً از پرداخت مجدد خودداری کنید و با پشتیبانی تماس بگیرید."
          : isFailed
            ? "پرداخت تأیید نشده است. اگر مبلغی از حساب شما کسر شده، پیش از پرداخت مجدد وضعیت را دوباره بررسی کنید یا با پشتیبانی تماس بگیرید."
            : callbackStatus === "error"
              ? "درگاه نتیجه قطعی ارسال نکرده است. تا دریافت وضعیت نهایی از سرور، از پرداخت مجدد خودداری کنید."
              : "تأیید نهایی هنوز از درگاه دریافت نشده است. تا مشخص شدن وضعیت قطعی، از پرداخت مجدد خودداری کنید.";

  const statusTone = loading || (!error && !isPaid && !isRefunded && !isFailed && !needsManualReview)
    ? "amber"
    : error || isFailed || needsManualReview
      ? "rose"
      : "emerald";

  const toneClasses = {
    amber: {
      icon: "bg-amber-100 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300",
      title: "text-amber-700 dark:text-amber-300",
      panel: "border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20",
    },
    rose: {
      icon: "bg-rose-100 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300",
      title: "text-rose-700 dark:text-rose-300",
      panel: "border-rose-200 bg-rose-50 dark:border-rose-900/50 dark:bg-rose-950/20",
    },
    emerald: {
      icon: "bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300",
      title: "text-emerald-700 dark:text-emerald-300",
      panel: "border-emerald-200 bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/20",
    },
  };

  const tone = toneClasses[statusTone];

  return (
    <main dir="rtl" className="mx-auto flex min-h-[65vh] max-w-3xl items-center px-4 py-10">
      <section className="w-full overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-[0_24px_80px_-32px_rgba(15,23,42,0.28)] dark:border-zinc-800 dark:bg-zinc-900">
        <div className="p-6 text-center sm:p-10">
          <div className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl ${tone.icon}`}>
            {loading ? (
              <FiRefreshCw className="animate-spin" size={28} />
            ) : isPaid || isRefunded ? (
              <FiCheckCircle size={30} />
            ) : error || isFailed ? (
              <FiAlertCircle size={30} />
            ) : (
              <FiClock size={30} />
            )}
          </div>

          <h1 className={`mt-5 text-xl font-black sm:text-2xl ${tone.title}`}>{heading}</h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-8 text-slate-600 dark:text-zinc-300">
            {description}
          </p>

          {payment && (
            <div className="mx-auto mt-8 max-w-lg rounded-2xl border border-slate-200 bg-slate-50 p-4 text-right dark:border-zinc-700 dark:bg-zinc-950/60 sm:p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                {payment.orderId && <Info label="شماره سفارش" value={Number(payment.orderId).toLocaleString("fa-IR")} />}
                <Info label={isRefunded ? "مبلغ بازپرداخت‌شده" : "مبلغ سفارش"} value={`${formatPrice(payment.totalAmount)} تومان`} />
                {payment.checkoutAttemptId && <Info label="شناسه پرداخت" value={Number(payment.checkoutAttemptId).toLocaleString("fa-IR")} />}
                <Info label="وضعیت پرداخت" value={paymentStatusLabel} />
                {payment.refId && <Info label="شماره پیگیری" value={payment.refId} />}
              </div>
            </div>
          )}

          {!hasValidOrderId && !hasValidCheckoutId && !loading && (
            <p className="mx-auto mt-6 max-w-lg rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
              شناسه سفارش در بازگشت از درگاه دریافت نشده است؛ از بخش سفارش‌های حساب کاربری وضعیت را پیگیری کنید.
            </p>
          )}

          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            {!isPaid && !isRefunded && (hasValidOrderId || hasValidCheckoutId) && (
              <button
                type="button"
                onClick={loadStatus}
                disabled={loading}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-cyan-600 to-blue-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg shadow-cyan-900/15 transition hover:-translate-y-0.5 hover:from-cyan-500 hover:to-blue-500 focus:outline-none focus:ring-4 focus:ring-cyan-500/20 disabled:cursor-wait disabled:opacity-65"
              >
                <FiRefreshCw className={loading ? "animate-spin" : ""} size={17} />
                {loading ? "در حال بررسی..." : error ? "تلاش مجدد برای دریافت وضعیت" : "بررسی دوباره وضعیت"}
              </button>
            )}

            <Link
              to="/"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-bold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <FiShoppingBag size={17} />
              بازگشت به فروشگاه
            </Link>
          </div>

          <p className="mt-6 text-xs leading-6 text-slate-500 dark:text-zinc-500">
            وضعیت پرداخت فقط بر اساس پاسخ سرور نمایش داده می‌شود؛ بازگشت از درگاه به‌تنهایی به معنی پرداخت موفق نیست.
          </p>
        </div>
      </section>
    </main>
  );
};

function Info({ label, value }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-slate-500 dark:text-zinc-500">{label}</p>
      <p className="mt-1 break-words text-sm font-bold text-slate-800 dark:text-zinc-100">{value}</p>
    </div>
  );
}

export default PaymentResult;
