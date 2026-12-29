import { useCallback, useEffect, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";
const inputClass = "w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-3 text-white outline-none transition focus:border-cyan-500";
const labelClass = "mb-2 block text-sm font-medium text-zinc-200";

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_URL}/admin/payment-settings${path}`, {
    ...options,
    credentials: "include",
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `درخواست ناموفق بود (${response.status})`);
  return data;
}

const statusLabels = {
  DISABLED: "غیرفعال",
  INCOMPLETE: "تنظیمات ناقص",
  BLOCKED_BY_SERVER_POLICY: "مسدود توسط سیاست امنیتی سرور",
  READY: "تنظیمات فعال؛ اتصال تست نشده",
};

export default function AdminPaymentSettings() {
  const [settings, setSettings] = useState(null);
  const [merchantId, setMerchantId] = useState("");
  const [revealedMerchantId, setRevealedMerchantId] = useState("");
  const [showMerchantId, setShowMerchantId] = useState(false);
  const [showNewMerchantId, setShowNewMerchantId] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest("/");
      setSettings(data);
      setMerchantId("");
      setRevealedMerchantId("");
      setShowMerchantId(false);
    } catch (err) {
      setError(err.message || "دریافت تنظیمات پرداخت ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const payload = {
        callbackUrl: settings.callbackUrl,
        environment: settings.environment,
        isEnabled: settings.isEnabled,
      };
      if (merchantId.trim()) payload.merchantId = merchantId.trim();
      const result = await apiRequest("/", { method: "PUT", body: JSON.stringify(payload) });
      setSettings(result.settings);
      setMerchantId("");
      setRevealedMerchantId("");
      setMessage(result.message || "تنظیمات ذخیره شد.");
    } catch (err) {
      setError(err.message || "ذخیره تنظیمات ناموفق بود.");
    } finally {
      setSaving(false);
    }
  }

  async function reveal() {
    setRevealing(true);
    setError("");
    try {
      const result = await apiRequest("/reveal-merchant-id", { method: "POST" });
      setRevealedMerchantId(result.merchantId);
      setShowMerchantId(true);
    } catch (err) {
      setError(err.message || "نمایش شناسه پذیرنده ناموفق بود.");
    } finally {
      setRevealing(false);
    }
  }

  async function removeMerchant() {
    const confirmation = window.prompt('برای حذف شناسه پذیرنده عبارت DELETE MERCHANT ID را وارد کن.');
    if (confirmation !== "DELETE MERCHANT ID") return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await apiRequest("/", {
        method: "PUT",
        body: JSON.stringify({ clearMerchantId: true, confirmation }),
      });
      setSettings(result.settings);
      setRevealedMerchantId("");
      setMerchantId("");
      setMessage("شناسه پذیرنده حذف شد و پرداخت غیرفعال باقی ماند.");
    } catch (err) {
      setError(err.message || "حذف شناسه پذیرنده ناموفق بود.");
    } finally {
      setSaving(false);
    }
  }

  async function copyMerchant() {
    if (!revealedMerchantId) return;
    try {
      await navigator.clipboard.writeText(revealedMerchantId);
      setMessage("شناسه پذیرنده کپی شد.");
    } catch {
      setError("مرورگر اجازه کپی خودکار نداد.");
    }
  }

  if (loading) return <main dir="rtl" className="p-6 text-zinc-400">در حال دریافت تنظیمات پرداخت...</main>;

  return (
    <main dir="rtl" className="space-y-6 text-white">
      <header>
        <h1 className="text-2xl font-bold">مدیریت درگاه پرداخت</h1>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-zinc-400">
          تنظیمات عملیاتی زرین‌پال از این صفحه مدیریت می‌شود. کلید رمزنگاری و اجازه فعال‌سازی پرداخت Production عمداً در اختیار پنل نیستند و فقط در محیط امن سرور تنظیم می‌شوند.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-zinc-700 bg-zinc-900 p-5">
          <p className="text-sm text-zinc-400">وضعیت درگاه</p>
          <p className="mt-2 text-lg font-bold">{statusLabels[settings?.status] || "نامشخص"}</p>
        </div>
        <div className="rounded-xl border border-zinc-700 bg-zinc-900 p-5">
          <p className="text-sm text-zinc-400">وضعیت Merchant ID</p>
          <p className="mt-2 text-lg font-bold">{settings?.hasMerchantId ? "ثبت شده و رمزنگاری‌شده" : "ثبت نشده"}</p>
        </div>
        <div className="rounded-xl border border-zinc-700 bg-zinc-900 p-5">
          <p className="text-sm text-zinc-400">محیط</p>
          <p className="mt-2 text-lg font-bold">{settings?.environment === "SANDBOX" ? "آزمایشی (Sandbox)" : "واقعی (Production)"}</p>
        </div>
        <div className="rounded-xl border border-amber-500/30 bg-zinc-900 p-5">
          <p className="text-sm text-zinc-400">تأیید IP سرور</p>
          <p className="mt-2 text-lg font-bold text-amber-300">
            {settings?.serverIpVerification?.verified === true ? "تأییدشده" : "تأییدنشده"}
          </p>
          <p className="mt-1 text-xs leading-5 text-zinc-500">API فعلی زرین‌پال وضعیت تأیید IP را ارائه نمی‌کند.</p>
        </div>
      </section>

      <form onSubmit={save} className="space-y-5 rounded-xl border border-zinc-700 bg-zinc-900 p-5">
        <h2 className="text-lg font-bold">اطلاعات اتصال زرین‌پال</h2>

        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor="merchantId">Merchant ID / شناسه پذیرنده</label>
            <div className="flex gap-2">
              <input id="merchantId" dir="ltr" type={showNewMerchantId ? "text" : "password"} autoComplete="new-password"
                maxLength={36} placeholder={settings?.merchantIdMasked || "UUID صادرشده در پنل زرین‌پال"}
                value={merchantId} onChange={(e) => setMerchantId(e.target.value)} className={inputClass} />
              <button type="button" className="rounded-lg border border-zinc-700 px-3" onClick={() => setShowNewMerchantId((v) => !v)} aria-label="نمایش مقدار ورودی">{showNewMerchantId ? "مخفی" : "نمایش"}</button>
            </div>
            <p className="mt-2 text-xs leading-6 text-zinc-400">برای حفظ مقدار فعلی، این فیلد را خالی بگذار. مقدار ذخیره‌شده با AES-256-GCM در سرور رمزنگاری می‌شود.</p>
            {settings?.hasMerchantId && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs text-zinc-400">مقدار ذخیره‌شده: {settings.merchantIdMasked}</span>
                <button type="button" onClick={reveal} disabled={revealing} className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs">{revealing ? "در حال دریافت..." : "نمایش مقدار کامل"}</button>
                {revealedMerchantId && <button type="button" onClick={copyMerchant} className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs">کپی</button>}
                <button type="button" onClick={removeMerchant} disabled={saving} className="rounded-md border border-red-500/40 px-3 py-1.5 text-xs text-red-300">حذف شناسه</button>
              </div>
            )}
            {showMerchantId && revealedMerchantId && <p dir="ltr" className="mt-2 break-all rounded-lg bg-zinc-950 p-3 font-mono text-sm">{revealedMerchantId}</p>}
          </div>

          <div>
            <label className={labelClass} htmlFor="environment">حالت اتصال</label>
            <select id="environment" className={inputClass} value={settings?.environment || "SANDBOX"}
              onChange={(e) => setSettings((v) => ({ ...v, environment: e.target.value, isEnabled: false }))}>
              <option value="SANDBOX">Sandbox — آزمایشی</option>
              <option value="PRODUCTION">Production — واقعی</option>
            </select>
            <p className="mt-2 text-xs leading-6 text-zinc-400">در Staging فقط Sandbox مجاز است. Production فقط با مجوز صریح سرور قابل انتخاب و فعال‌سازی خواهد بود.</p>
          </div>

          <div className="md:col-span-2">
            <label className={labelClass} htmlFor="callbackUrl">Callback URL</label>
            <input id="callbackUrl" dir="ltr" type="url" className={inputClass}
              placeholder="https://staging-api.persoona.ir/api/payments/callback"
              value={settings?.callbackUrl || ""}
              readOnly={Boolean(settings?.callbackLocked)}
              onChange={(e) => setSettings((v) => ({ ...v, callbackUrl: e.target.value, isEnabled: false }))} />
            <p className="mt-2 text-xs leading-6 text-zinc-400">
              {settings?.callbackLocked
                ? "در محیط Staging این آدرس به‌صورت اجباری روی دامنه اختصاصی Staging قفل شده و قابل تغییر نیست."
                : "مسیر باید دقیقاً /api/payments/callback باشد."}
            </p>
            {!settings?.callbackLocked && (
              <button type="button" onClick={() => setSettings((v) => ({ ...v, callbackUrl: "", isEnabled: false }))}
                className="mt-2 rounded-md border border-red-500/40 px-3 py-1.5 text-xs text-red-300">حذف Callback</button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800 pt-4">
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={Boolean(settings?.isEnabled)}
              onChange={(e) => setSettings((v) => ({ ...v, isEnabled: e.target.checked }))}
              className="h-4 w-4 accent-cyan-500" />
            فعال‌سازی درگاه (مشروط به سیاست سرور)
          </label>
          <button type="submit" disabled={saving} className="rounded-lg bg-cyan-700 px-5 py-3 font-semibold transition hover:bg-cyan-600 disabled:opacity-50">
            {saving ? "در حال ذخیره..." : "ذخیره تنظیمات"}
          </button>
        </div>
        {!settings?.serverPolicyAllows && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-6 text-amber-200">سیاست امنیتی سرور اجازه فعال‌سازی این حالت را نمی‌دهد. پرداخت واقعی همچنان غیرفعال خواهد ماند.</p>}
      </form>

      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{message}</p>}

      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-6 text-amber-200">وضعیت IP عمداً «تأییدنشده» نمایش داده می‌شود؛ تا زمانی که پاسخ قابل اتکا از زرین‌پال دریافت نشود، هیچ نشان Verified صادر نخواهد شد.</p>
      <section className="rounded-xl border border-zinc-700 bg-zinc-900 p-5">
        <h2 className="font-bold">پارامترهای خارج از تنظیمات درگاه</h2>
        <ul className="mt-3 list-inside list-disc space-y-2 text-sm leading-7 text-zinc-400">
          <li>IP عمومی سرور از زیرساخت و شبکه سرور به دست می‌آید؛ این مقدار پارامتر درخواست پرداخت زرین‌پال نیست.</li>
          <li>وضعیت تأیید IP یا کد پیگیری آن در API پرداخت فعلی قابل اثبات نیست؛ پنل آن را تأییدشده نمایش نمی‌دهد.</li>
          <li>ساختار فیلدهای درخواست، مبلغ، Authority و Verify در کد سرور ثابت می‌ماند و از پنل قابل تغییر دلخواه نیست.</li>
          <li>تغییر Merchant ID، Callback یا محیط، درگاه را تا فعال‌سازی مجدد مدیر غیرفعال می‌کند.</li>
        </ul>
      </section>
    </main>
  );
}
