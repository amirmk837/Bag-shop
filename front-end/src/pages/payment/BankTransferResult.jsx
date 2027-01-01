import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getBankTransferCheckoutStatus, submitBankTransferCheckoutReceipt } from "../../services/paymentApi";

const formatPrice = (value) => `${Number(value || 0).toLocaleString("fa-IR")} تومان`;

export default function BankTransferResult() {
  const [params] = useSearchParams();
  const checkoutAttemptId = Number(params.get("checkoutId"));
  const validId = Number.isSafeInteger(checkoutAttemptId) && checkoutAttemptId > 0;
  const [payment, setPayment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [receiptFile, setReceiptFile] = useState(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(0);

  const load = useCallback(async (silent = false) => {
    if (!validId) {
      setError("شناسه تلاش پرداخت معتبر نیست. از بخش سفارش‌های حساب کاربری وضعیت را پیگیری کنید.");
      setLoading(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const current = await getBankTransferCheckoutStatus(checkoutAttemptId);
      setPayment(current);
      setError("");
    } catch (requestError) {
      setError(requestError.message || "دریافت وضعیت پرداخت ناموفق بود.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [checkoutAttemptId, validId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (payment?.paymentStatus !== "REQUESTED" || payment?.receiptStatus !== "PENDING") return undefined;
    const timer = window.setInterval(() => { void load(true); }, 5000);
    return () => window.clearInterval(timer);
  }, [load, payment?.paymentStatus, payment?.receiptStatus]);

  useEffect(() => {
    const firstTick = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearTimeout(firstTick);
      window.clearInterval(interval);
    };
  }, []);

  const canUpload = payment && (
    (payment.paymentStatus === "CREATED" && payment.receiptStatus === null && now < new Date(payment.receiptDeadlineAt).getTime()) ||
    (payment.paymentStatus === "FAILED" && payment.receiptStatus === "REJECTED")
  );
  const deadlineExpired = payment?.paymentStatus === "CREATED" && now >= new Date(payment.receiptDeadlineAt).getTime();
  const deadlineSeconds = payment?.receiptDeadlineAt
    ? Math.max(0, Math.ceil((new Date(payment.receiptDeadlineAt).getTime() - now) / 1000))
    : null;

  const paid = payment?.paymentStatus === "PAID" && payment?.orderStatus === "PAID" && Boolean(payment?.orderId);
  const refunded = payment?.paymentStatus === "REFUNDED";
  const needsReview = payment?.paymentStatus === "NEEDS_REVIEW";
  const rejected = payment?.paymentStatus === "FAILED" && payment?.receiptStatus === "REJECTED";
  const expired = payment?.paymentStatus === "FAILED" && !payment?.receiptStatus;

  useEffect(() => {
    if (paid || expired || refunded) {
      try { window.sessionStorage.removeItem("persoona.checkout.idempotency.v1"); } catch (storageError) { console.warn("Could not clear the completed checkout key.", storageError); }
    }
  }, [paid, expired, refunded]);

  const upload = async (event) => {
    event.preventDefault();
    if (!canUpload || !receiptFile || submitting) return;
    setSubmitting(true);
    setError("");
    setMessage("");
    try {
      await submitBankTransferCheckoutReceipt(checkoutAttemptId, receiptFile, note);
      setReceiptFile(null);
      setNote("");
      setMessage("رسید ثبت شد و برای بررسی مدیریت ارسال شد. تا اعلام نتیجه، از پرداخت مجدد خودداری کنید.");
      await load(true);
    } catch (uploadError) {
      setError(uploadError.message || "ثبت رسید ناموفق بود.");
    } finally {
      setSubmitting(false);
    }
  };

  const statusText = refunded ? "بازپرداخت ثبت شده"
    : paid ? "پرداخت تأیید شد"
      : needsReview ? "نیازمند پیگیری مدیریت"
      : rejected ? "رسید رد شده است"
        : expired ? "مهلت ارسال رسید پایان یافته"
          : payment?.paymentStatus === "REQUESTED" ? "در انتظار بررسی رسید"
            : "در انتظار ارسال رسید";

  return (
    <main dir="rtl" className="mx-auto flex min-h-[65vh] max-w-3xl items-center px-4 py-10 text-white">
      <section className="w-full rounded-3xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl sm:p-9">
        <h1 className="text-center text-2xl font-black">پرداخت کارت‌به‌کارت</h1>
        {loading ? <p className="py-12 text-center text-zinc-400">در حال دریافت اطلاعات پرداخت...</p> : (
          <>
            {error && <p role="alert" className="mt-5 rounded-xl border border-red-800/60 bg-red-950/30 p-3 text-sm text-red-300">{error}</p>}
            {payment && (
              <>
                <div className="mt-6 rounded-2xl border border-zinc-700 bg-zinc-950 p-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Info label="شناسه تلاش پرداخت" value={payment.checkoutAttemptId.toLocaleString("fa-IR")} />
                    <Info label={refunded ? "مبلغ بازپرداخت‌شده" : "مبلغ قابل واریز"} value={formatPrice(payment.totalAmount)} />
                    <Info label="وضعیت" value={statusText} />
                    {payment.orderId && <Info label="شماره سفارش" value={payment.orderId.toLocaleString("fa-IR")} />}
                  </div>
                </div>

                {refunded ? (
                  <div className="mt-6 rounded-2xl border border-emerald-800/60 bg-emerald-950/30 p-5">
                    <h2 className="font-bold text-emerald-300">بازپرداخت وجه ثبت شده است</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">مدیریت فروشگاه بازپرداخت را خارج از سایت انجام داده و سابقه آن را ثبت کرده است. برای جزئیات بیشتر با پشتیبانی تماس بگیرید.</p>
                  </div>
                ) : paid ? (
                  <div className="mt-6 rounded-2xl border border-emerald-800/60 bg-emerald-950/30 p-5 text-center">
                    <h2 className="text-lg font-bold text-emerald-300">واریز و رسید تأیید شد و سفارش ثبت شد</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">سفارش شما اکنون در بخش سفارش‌های حساب کاربری قابل مشاهده است.</p>
                    <Link to="/account/orders" className="mt-4 inline-flex rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white">مشاهده سفارش‌ها</Link>
                  </div>
                ) : needsReview ? (
                  <div className="mt-6 rounded-2xl border border-amber-800/60 bg-amber-950/30 p-5">
                    <h2 className="font-bold text-amber-200">وجه تأیید شده، اما سفارش ثبت نشده است</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">به‌دلیل مشکل موجودی یا اطلاعات سفارش، ایجاد سفارش کامل نشد. پرداخت دیگری انجام ندهید و برای تعیین‌تکلیف وجه با پشتیبانی تماس بگیرید.</p>
                  </div>
                ) : expired ? (
                  <div className="mt-6 rounded-2xl border border-amber-800/60 bg-amber-950/30 p-5">
                    <h2 className="font-bold text-amber-200">مهلت ارسال رسید پایان یافته است</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">سفارشی ثبت یا موجودی‌ای رزرو نشده است و سبد خرید شما محفوظ مانده. به checkout برگردید و تلاش تازه‌ای بسازید.</p>
                    <Link to="/checkout" className="mt-4 inline-flex rounded-xl bg-cyan-700 px-5 py-3 text-sm font-bold text-white">شروع دوباره پرداخت</Link>
                  </div>
                ) : rejected ? (
                  <div className="mt-6 rounded-2xl border border-red-800/60 bg-red-950/30 p-4">
                    <h2 className="font-bold text-red-300">رسید قبلی تأیید نشد</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">{payment.rejectionReason || "لطفاً رسید واضح و معتبر دیگری ارسال کنید."}</p>
                  </div>
                ) : payment.paymentStatus === "REQUESTED" ? (
                  <div className="mt-6 rounded-2xl border border-cyan-800/60 bg-cyan-950/20 p-4">
                    <h2 className="font-bold text-cyan-200">رسید در صف بررسی مدیریت است</h2>
                    <p className="mt-2 text-sm leading-7 text-zinc-300">سفارش هنوز ساخته نشده و هیچ موجودی‌ای رزرو نشده است. پس از تأیید رسید، موجودی کنترل و سفارش ثبت می‌شود. از پرداخت مجدد خودداری کنید.</p>
                  </div>
                ) : null}

                {canUpload && (
                  <section className="mt-6 rounded-2xl border border-zinc-700 bg-zinc-950 p-5">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Info label="بانک مقصد" value={payment.bankName} />
                      <Info label="صاحب حساب" value={payment.accountHolder} />
                    </div>
                    <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
                      <p className="text-xs text-zinc-400">شماره کارت مقصد</p>
                      <p dir="ltr" className="mt-2 text-left text-xl font-black tracking-wider">{payment.cardNumber}</p>
                      <button type="button" onClick={() => navigator.clipboard?.writeText(String(payment.cardNumber || "").replace(/\s/g, ""))} className="mt-3 rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300">کپی شماره کارت</button>
                    </div>
                    {payment.paymentStatus === "CREATED" && deadlineSeconds !== null && (
                      <p className="mt-3 text-xs text-amber-200">مهلت ارسال رسید: {Math.floor(deadlineSeconds / 60).toLocaleString("fa-IR")}:{String(deadlineSeconds % 60).padStart(2, "0")}</p>
                    )}
                    <form onSubmit={upload} className="mt-5 space-y-3">
                      <label className="block text-sm text-zinc-300">تصویر رسید (حداکثر ۵ مگابایت)
                        <input type="file" required accept="image/jpeg,image/png,image/webp,image/avif" onChange={(event) => setReceiptFile(event.target.files?.[0] || null)} className="mt-2 block w-full rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm" />
                      </label>
                      <textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="توضیحات اختیاری" className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm" />
                      <button type="submit" disabled={!receiptFile || submitting || deadlineExpired} className="w-full rounded-xl bg-cyan-700 px-5 py-3 font-bold text-white disabled:opacity-50">{submitting ? "در حال ثبت رسید..." : rejected ? "ارسال رسید اصلاح‌شده" : "ثبت رسید برای بررسی"}</button>
                    </form>
                  </section>
                )}
              </>
            )}
            {message && <p role="status" className="mt-4 rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-300">{message}</p>}
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={() => load(true)} disabled={refreshing} className="rounded-xl border border-zinc-700 px-5 py-3 text-sm font-bold text-zinc-200 disabled:opacity-50">{refreshing ? "در حال بررسی..." : "بررسی دوباره وضعیت"}</button>
              <Link to="/account/orders" className="rounded-xl border border-zinc-700 px-5 py-3 text-sm font-bold text-zinc-200">سفارش‌های من</Link>
              <Link to="/" className="rounded-xl border border-zinc-700 px-5 py-3 text-sm font-bold text-zinc-200">بازگشت به فروشگاه</Link>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function Info({ label, value }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 break-words text-sm font-bold text-zinc-100">{value || "—"}</p>
    </div>
  );
}
