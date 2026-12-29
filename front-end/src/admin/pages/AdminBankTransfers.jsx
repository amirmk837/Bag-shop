import { useCallback, useEffect, useState } from "react";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/+$/, "");
const money = (rial) => `${Math.round(Number(rial || 0) / 10).toLocaleString("fa-IR")} تومان`;
const request = async (path, options = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    ...options, credentials: "include",
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "درخواست ناموفق بود.");
  return data;
};

export default function AdminBankTransfers() {
  const [accounts, setAccounts] = useState([]);
  const [queue, setQueue] = useState([]);
  const [queuePage, setQueuePage] = useState(1);
  const [queuePagination, setQueuePagination] = useState(null);
  const [form, setForm] = useState({ bankName: "", accountHolder: "", cardNumber: "", sortOrder: "0" });
  const [editingId, setEditingId] = useState(null);
  const [reviewHoursText, setReviewHoursText] = useState("رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.");
  const [savingHours, setSavingHours] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reviewModal, setReviewModal] = useState(null);
  const [reviewReason, setReviewReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [accountData, queueData, settingsData] = await Promise.all([
        request("/admin/bank-transfers/accounts"),
        request("/admin/bank-transfers/review-queue?page=" + queuePage + "&pageSize=20"),
        request("/admin/bank-transfers/settings"),
      ]);
      setAccounts(accountData.items || []);
      setQueue(queueData.items || []);
      setQueuePagination(queueData.pagination || null);
      setReviewHoursText(settingsData.data?.reviewHoursText || "رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.");
    } catch (err) { setError(err.message || "دریافت اطلاعات ناموفق بود."); }
    finally { setLoading(false); }
  }, [queuePage]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => { if (active) void load(); });
    return () => { active = false; };
  }, [load]);

  const createAccount = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const payload = { ...form, sortOrder: Number(form.sortOrder) };
      if (editingId) {
        await request(`/admin/bank-transfers/accounts/${editingId}`, { method: "PATCH", body: JSON.stringify(payload) });
        setMessage("اطلاعات حساب مقصد به‌روزرسانی شد.");
      } else {
        await request("/admin/bank-transfers/accounts", { method: "POST", body: JSON.stringify(payload) });
        setMessage("حساب مقصد با موفقیت اضافه شد.");
      }
      setEditingId(null);
      setForm({ bankName: "", accountHolder: "", cardNumber: "", sortOrder: "0" });
      await load();
    } catch (err) { setError(err.message || "ثبت حساب ناموفق بود."); }
    finally { setSaving(false); }
  };

  const editAccount = (account) => {
    setEditingId(account.id);
    setForm({ bankName: account.bankName, accountHolder: account.accountHolder, cardNumber: account.cardNumber, sortOrder: String(account.sortOrder ?? 0) });
    setError(""); setMessage("");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm({ bankName: "", accountHolder: "", cardNumber: "", sortOrder: "0" });
  };

  const toggleAccount = async (account) => {
    setError(""); setMessage("");
    try {
      await request(`/admin/bank-transfers/accounts/${account.id}`, { method: "PATCH", body: JSON.stringify({ isActive: !account.isActive }) });
      setMessage("وضعیت حساب بانکی به‌روزرسانی شد.");
      await load();
    } catch (err) { setError(err.message || "تغییر وضعیت حساب ناموفق بود."); }
  };

  const saveReviewHours = async (event) => {
    event.preventDefault();
    if (savingHours) return;
    setSavingHours(true); setError(""); setMessage("");
    try {
      await request("/admin/bank-transfers/settings", {
        method: "PATCH",
        body: JSON.stringify({ reviewHoursText }),
      });
      setMessage("ساعات بررسی رسیدها ذخیره شد.");
    } catch (err) {
      setError(err.message || "ذخیره ساعات بررسی ناموفق بود.");
    } finally { setSavingHours(false); }
  };

  const openReviewModal = (item, decision) => {
    setError("");
    setReviewReason("");
    setReviewModal({ item, decision });
  };

  const closeReviewModal = () => {
    if (reviewModal && busyId === reviewModal.item.id) return;
    setReviewModal(null);
    setReviewReason("");
  };

  const review = async () => {
    if (!reviewModal) return;
    const { item, decision } = reviewModal;
    const reason = reviewReason.trim();
    if (decision === "REJECT" && !reason) {
      setError("برای رد رسید، علت رد را وارد کنید.");
      return;
    }
    setBusyId(item.id); setError(""); setMessage("");
    try {
      const endpoint = item.checkoutAttemptId
        ? `/admin/bank-transfers/review-checkouts/${item.id}`
        : `/admin/bank-transfers/review/${item.id}`;
      const result = await request(endpoint, {
        method: "POST", body: JSON.stringify({ decision, reason }),
      });
      setMessage(result.data?.paymentStatus === "NEEDS_REVIEW"
        ? "واریز تأیید شد، اما سفارش به‌دلیل مشکل موجودی یا اطلاعات ایجاد نشد؛ پیگیری دستی لازم است."
        : decision === "APPROVE"
          ? "پرداخت تأیید شد و سفارش ثبت شد."
          : "رسید رد شد؛ مشتری می‌تواند رسید اصلاح‌شده ارسال کند.");
      setReviewModal(null);
      setReviewReason("");
      await load();
    } catch (err) { setError(err.message || "بررسی رسید ناموفق بود."); }
    finally { setBusyId(null); }
  };

  const deleteRequest = async (item) => {
    const orderId = item.payment?.orderId;
    if (!window.confirm("درخواست کارت‌به‌کارت سفارش شماره #" + orderId + "، تمام سوابق پرداخت مرتبط و فایل رسید برای همیشه حذف می‌شوند. در سفارش پرداخت‌نشده، کالاها به سبد خرید بازمی‌گردند. ادامه می‌دهید؟")) return;
    if (busyId === item.id) return;
    setBusyId(item.id); setError(""); setMessage("");
    try {
      await request("/admin/bank-transfers/payments/" + item.paymentId, { method: "DELETE" });
      setMessage("درخواست، رسید و سفارش مرتبط حذف شد.");
      await load();
    } catch (err) {
      setError(err.message || "حذف کامل درخواست ناموفق بود.");
    } finally {
      setBusyId(null);
    }
  };
  return (
    <main dir="rtl" className="space-y-6 text-white">
      <header>
        <h1 className="text-2xl font-black">مدیریت کارت‌به‌کارت</h1>
        <p className="mt-2 text-sm leading-7 text-zinc-400">حساب‌های مقصد را مدیریت کن و رسیدهای پرداخت را بررسی کن. تأیید رسید، پرداخت و سفارش را در یک تراکنش ثبت می‌کند.</p>
      </header>
      {error && <p role="alert" className="rounded-xl border border-red-800/60 bg-red-950/30 p-3 text-sm text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-300">{message}</p>}

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <h2 className="mb-3 text-lg font-bold">ساعات بررسی رسیدها</h2>
        <p className="mb-3 text-xs leading-6 text-zinc-400">این متن در checkout و تاریخچه سفارش مشتری نمایش داده می‌شود. ثبت سفارش و ارسال رسید مستقل از ساعات بررسی، شبانه‌روزی در دسترس است.</p>
        <form onSubmit={saveReviewHours} className="space-y-3">
          <textarea required minLength={5} maxLength={240} rows={2} value={reviewHoursText} onChange={(event) => setReviewHoursText(event.target.value)} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white" />
          <button disabled={savingHours} className="rounded-xl border border-cyan-800 px-4 py-2 text-sm font-bold text-cyan-300 disabled:opacity-50">{savingHours ? "در حال ذخیره..." : "ذخیره ساعات بررسی"}</button>
        </form>
      </section>

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <h2 className="mb-4 text-lg font-bold">افزودن حساب مقصد</h2>
        <form onSubmit={createAccount} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-zinc-400">نام بانک<input required maxLength={80} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white" /></label>
          <label className="text-xs text-zinc-400">نام صاحب حساب<input required maxLength={120} value={form.accountHolder} onChange={(e) => setForm({ ...form, accountHolder: e.target.value })} className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white" /></label>
          <label className="text-xs text-zinc-400">شماره کارت ۱۶ رقمی<input required dir="ltr" inputMode="numeric" pattern="[0-9 -]{16,23}" maxLength={23} value={form.cardNumber} onChange={(e) => setForm({ ...form, cardNumber: e.target.value })} className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white" /></label>
          <label className="text-xs text-zinc-400">ترتیب نمایش<input type="number" min="0" max="10000" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} className="mt-2 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white" /></label>
          <button disabled={saving} className="rounded-xl bg-cyan-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2 lg:col-span-4">{saving ? "در حال ذخیره..." : editingId ? "ذخیره تغییرات حساب" : "افزودن حساب بانکی"}</button>
          {editingId && <button type="button" onClick={cancelEdit} className="rounded-xl border border-zinc-700 px-5 py-3 text-sm text-zinc-300 sm:col-span-2 lg:col-span-4">لغو ویرایش</button>}
        </form>
      </section>

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <div className="mb-4 flex items-center justify-between gap-3"><h2 className="text-lg font-bold">حساب‌های مقصد</h2><span className="text-xs text-zinc-500">{accounts.length.toLocaleString("fa-IR")} حساب</span></div>
        {loading ? <p className="text-sm text-zinc-400">در حال دریافت...</p> : accounts.length ? <div className="space-y-3">{accounts.map((account) => <div key={account.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4"><div><p className="font-bold">{account.bankName} — {account.accountHolder}</p><p dir="ltr" className="mt-1 text-left text-sm tracking-wider text-zinc-400">{account.cardNumber}</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => editAccount(account)} className="rounded-lg border border-cyan-800 px-3 py-2 text-xs font-bold text-cyan-300">ویرایش</button><button type="button" onClick={() => toggleAccount(account)} className={`rounded-lg border px-3 py-2 text-xs font-bold ${account.isActive ? "border-emerald-800 text-emerald-300" : "border-zinc-700 text-zinc-400"}`}>{account.isActive ? "فعال — غیرفعال‌سازی" : "غیرفعال — فعال‌سازی"}</button></div></div>)}</div> : <p className="text-sm text-zinc-500">هنوز حسابی ثبت نشده است.</p>}
      </section>

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">تمام درخواست‌های کارت‌به‌کارت</h2><button type="button" onClick={load} disabled={loading} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 disabled:opacity-50">بروزرسانی</button></div>
        {loading ? <p className="text-sm text-zinc-400">در حال دریافت...</p> : queue.length ? <div className="space-y-4">{queue.map((item) => <article key={item.checkoutAttemptId ? `checkout-${item.checkoutAttemptId}` : `legacy-${item.id}`} className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
          <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <p><span className="text-zinc-500">{item.checkoutAttemptId ? "تلاش پرداخت: " : "سفارش: "}</span>{item.payment?.orderId ? `#${item.payment.orderId}` : item.checkoutAttemptId ? `#${item.checkoutAttemptId} — سفارش هنوز ایجاد نشده` : "—"}</p>
            <p><span className="text-zinc-500">مشتری: </span>{item.payment?.order?.user?.username || "—"}</p>
            <p><span className="text-zinc-500">مبلغ: </span><strong>{money(item.payment?.amountRial)}</strong></p>
            <p><span className="text-zinc-500">وضعیت درخواست: </span>{item.status}</p>
            <p><span className="text-zinc-500">وضعیت پرداخت: </span>{item.payment?.status}</p>
            <p><span className="text-zinc-500">وضعیت سفارش: </span>{item.payment?.order?.status || (item.checkoutAttemptId ? "پس از تأیید رسید ساخته می‌شود" : "—")}</p>
            {item.checkoutAttempt?.status === "NEEDS_REVIEW" && <p className="sm:col-span-2 rounded-lg border border-amber-800/60 bg-amber-950/30 p-2 text-amber-200">وجه تأیید شده اما سفارش ایجاد نشده است؛ بررسی بازپرداخت یا تعیین‌تکلیف دستی لازم است.</p>}
            {item.bankNameSnapshot && <p><span className="text-zinc-500">بانک مقصد: </span>{item.bankNameSnapshot}</p>}
            {item.accountHolderSnapshot && <p><span className="text-zinc-500">صاحب حساب: </span>{item.accountHolderSnapshot}</p>}
            {item.cardNumberSnapshot && <p><span className="text-zinc-500">کارت مقصد: </span><span dir="ltr">{item.cardNumberSnapshot}</span></p>}
          </div>
          {item.customerNote && <p className="mt-3 rounded-lg bg-zinc-900 p-3 text-sm text-zinc-300">توضیح مشتری: {item.customerNote}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {item.receiptAvailable && <a href={`${API_URL}/admin/bank-transfers/${item.checkoutAttemptId ? "checkout-receipts" : "receipts"}/${item.id}`} target="_blank" rel="noreferrer" className="rounded-lg border border-cyan-800 px-3 py-2 text-xs font-bold text-cyan-300">مشاهده رسید خصوصی</a>}
            {item.status === "PENDING" && (item.payment?.status === "UNDER_REVIEW" || (item.checkoutAttemptId && item.payment?.status === "REQUESTED")) && <>
              <button type="button" disabled={busyId === item.id} onClick={() => openReviewModal(item, "APPROVE")} className="rounded-lg border border-emerald-700/70 bg-emerald-950/40 px-4 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-900/60 disabled:opacity-50">تأیید پرداخت</button>
              <button type="button" disabled={busyId === item.id} onClick={() => openReviewModal(item, "REJECT")} className="rounded-lg border border-red-700/70 bg-red-950/30 px-4 py-2 text-xs font-bold text-red-300 transition hover:bg-red-900/50 disabled:opacity-50">رد رسید</button>
            </>}
            {!item.checkoutAttemptId && <button type="button" disabled={busyId === item.id} onClick={() => deleteRequest(item)} className="rounded-lg border border-red-700 bg-red-950/50 px-4 py-2 text-xs font-bold text-red-200 disabled:opacity-50">{busyId === item.id ? "در حال انجام..." : "حذف کامل درخواست و سفارش"}</button>}
          </div>
        </article>)}</div> : <p className="text-sm text-zinc-500">درخواستی برای نمایش وجود ندارد.</p>}
        {queuePagination && queuePagination.totalPages > 1 && <div className="mt-5 flex items-center justify-between gap-3 border-t border-zinc-800 pt-4">
          <button type="button" disabled={queuePage <= 1 || loading} onClick={() => setQueuePage((page) => Math.max(1, page - 1))} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 disabled:opacity-40">صفحه قبل</button>
          <span className="text-xs text-zinc-500">صفحه {queuePagination.page.toLocaleString("fa-IR")} از {queuePagination.totalPages.toLocaleString("fa-IR")} — {queuePagination.total.toLocaleString("fa-IR")} درخواست</span>
          <button type="button" disabled={queuePage >= queuePagination.totalPages || loading} onClick={() => setQueuePage((page) => page + 1)} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 disabled:opacity-40">صفحه بعد</button>
        </div>}
      </section>
      {reviewModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeReviewModal(); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="bank-transfer-review-title" className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${reviewModal.decision === "APPROVE" ? "border-emerald-700/70 bg-zinc-950 shadow-emerald-950/30" : "border-red-700/70 bg-zinc-950 shadow-red-950/30"}`}>
            <div className={`mb-4 flex h-12 w-12 items-center justify-center rounded-full text-2xl font-black ${reviewModal.decision === "APPROVE" ? "bg-emerald-950 text-emerald-300" : "bg-red-950 text-red-300"}`}>{reviewModal.decision === "APPROVE" ? "✓" : "!"}</div>
            <h2 id="bank-transfer-review-title" className={`text-xl font-black ${reviewModal.decision === "APPROVE" ? "text-emerald-300" : "text-red-300"}`}>{reviewModal.decision === "APPROVE" ? "تأیید نهایی رسید پرداخت" : "رد نهایی رسید پرداخت"}</h2>
            <p className="mt-3 text-sm leading-7 text-zinc-300">{reviewModal.item.payment?.orderId ? <>سفارش شماره <strong>#{reviewModal.item.payment.orderId}</strong></> : <>تلاش پرداخت شماره <strong>#{reviewModal.item.checkoutAttemptId}</strong> — سفارش هنوز ساخته نشده</>} به مبلغ <strong>{money(reviewModal.item.payment?.amountRial)}</strong></p>
            {reviewModal.decision === "APPROVE" ? (
              <p className="mt-3 rounded-xl border border-emerald-900/70 bg-emerald-950/30 p-3 text-sm leading-7 text-emerald-200">{reviewModal.item.checkoutAttemptId
                ? "با تأیید، ابتدا موجودی دوباره کنترل می‌شود و سپس سفارش و پرداخت در یک تراکنش ثبت می‌شوند. فقط پس از تطبیق قطعی مبلغ، کارت مقصد و رسید ادامه بده؛ در صورت مشکل موجودی، سفارش ساخته نمی‌شود و مورد نیازمند تعیین‌تکلیف دستی خواهد بود."
                : "با تأیید، وضعیت پرداخت موفق می‌شود و سفارش به وضعیت «تأییدشده» منتقل خواهد شد. فقط در صورت تطبیق قطعی مبلغ و رسید ادامه بده."}</p>
            ) : (
              <>
                <p className="mt-3 rounded-xl border border-red-900/70 bg-red-950/30 p-3 text-sm leading-7 text-red-200">با رد رسید، مشتری باید علت رد را ببیند و رسید اصلاح‌شده ارسال کند.</p>
                <label className="mt-4 block text-sm text-zinc-300">علت رد <textarea autoFocus required minLength={1} maxLength={500} rows={3} value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} placeholder="علت دقیق رد رسید را بنویس..." className="mt-2 w-full rounded-xl border border-red-900/70 bg-zinc-900 p-3 text-sm text-white outline-none focus:border-red-500" /></label>
              </>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button type="button" onClick={closeReviewModal} disabled={busyId === reviewModal.item.id} className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-900 disabled:opacity-50">بازگشت</button>
              <button type="button" onClick={review} disabled={busyId === reviewModal.item.id || (reviewModal.decision === "REJECT" && !reviewReason.trim())} className={`rounded-xl px-5 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 ${reviewModal.decision === "APPROVE" ? "bg-emerald-700 hover:bg-emerald-600" : "bg-red-700 hover:bg-red-600"}`}>{busyId === reviewModal.item.id ? "در حال ثبت..." : reviewModal.decision === "APPROVE" ? "بله، پرداخت تأیید شود" : "بله، رسید رد شود"}</button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
