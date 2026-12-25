import { useEffect, useState } from "react";
import { getSiteSettings, saveSiteSettings } from "../../services/siteSettingsApi";
import { useSiteSettings } from "../../context/useSiteSettings";

const initial = { storeName: "Persoona", phone: "", headerText: "", footerAbout: "", footerCaption: "", showPopularShowcase: true, showDiscountShowcase: true, storeBenefits: [{ icon: "◈", title: "انتخاب متنوع", detail: "دسته‌بندی‌های کاربردی" }, { icon: "٪", title: "پیشنهادهای ویژه", detail: "قیمت‌های تخفیف‌دار" }, { icon: "↗", title: "خرید آسان", detail: "دسترسی سریع به محصولات" }], contactEmail: "", storeAddress: "", mapUrl: "", legalContent: "", showFooterSocialLinks: true, showFooterContact: true, showFooterTrustBadges: true, showFooterAboutLinks: true, showFooterShippingLinks: true, showFooterCaption: true, logoUrl: "", footerLogoUrl: "", logoFile: null, footerLogoFile: null };

function TextField({ label, name, value, onChange, multiline = false, maxLength = 180, inputType = "text" }) {
  const common = "w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-white outline-none focus:border-cyan-500";
  return <label className="block space-y-2"><span className="text-sm text-zinc-300">{label}</span>{multiline ? <textarea name={name} value={value || ""} onChange={onChange} maxLength={maxLength} rows={4} className={common} /> : <input type={inputType} name={name} value={value || ""} onChange={onChange} maxLength={maxLength} className={common} />}</label>;
}

export default function AdminSiteSettings() {
  const { refreshSiteSettings } = useSiteSettings();
  const [form, setForm] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    getSiteSettings().then((data) => { if (active) setForm({ ...initial, ...data }); })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const change = (event) => setForm((old) => ({ ...old, [event.target.name]: event.target.value }));
  const updateBenefit = (index, key, value) => setForm((old) => ({
    ...old,
    storeBenefits: old.storeBenefits.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item),
  }));
  const addBenefit = () => {
    if (form.storeBenefits.length >= 6) return;
    setForm((old) => ({ ...old, storeBenefits: [...old.storeBenefits, { icon: "✦", title: "", detail: "" }] }));
  };
  const removeBenefit = (index) => setForm((old) => ({
    ...old,
    storeBenefits: old.storeBenefits.filter((_, itemIndex) => itemIndex !== index),
  }));
  const chooseFile = (key) => (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp", "image/tiff", "image/svg+xml"].includes(file.type)) {
      setError("فرمت‌های رایج تصویر؛ تبدیل خودکار به WebP در سرور."); event.target.value = ""; return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError("حجم هر لوگو حداکثر ۳ مگابایت است."); event.target.value = ""; return;
    }
    setError("");
    setForm((old) => ({ ...old, [key]: file }));
  };

  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      const saved = await saveSiteSettings(form);
      setForm({ ...initial, ...saved });
      await refreshSiteSettings();
      setMessage("تنظیمات با موفقیت ذخیره شد.");
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  };

  const imageField = (title, key, urlKey) => (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
      <label className="block text-sm font-semibold text-zinc-200">{title}</label>
      <p className="mt-1 text-xs text-zinc-500">فرمت‌های رایج تصویر · حداکثر ۳ مگابایت · پیشنهاد ابعاد: لوگوی اصلی ۵۱۲×۵۱۲ و لوگوی فوتر ۶۰۰×۲۵۰ پیکسل</p>
      {(form[key] || form[urlKey]) && <img src={form[key] ? URL.createObjectURL(form[key]) : form[urlKey]} alt={title} className="my-3 h-20 max-w-48 object-contain" />}
      <input type="file" accept="image/*" onChange={chooseFile(key)} className="mt-3 block w-full text-sm text-zinc-400" />
    </div>
  );

  if (loading) return <p className="p-8 text-zinc-400">در حال دریافت تنظیمات...</p>;
  return <main dir="rtl" className="space-y-5 text-white">
    <header><h1 className="text-2xl font-bold">تنظیمات ظاهری سایت</h1><p className="mt-2 text-sm leading-7 text-zinc-400">نام فروشگاه، لوگوها و متن‌های ثابت سربرگ و فوتر را از این بخش مدیریت کن.</p></header>
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-4 sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="نام فروشگاه" name="storeName" value={form.storeName} onChange={change} maxLength={80} />
        <TextField label="شماره تماس فروشگاه" name="phone" value={form.phone} onChange={change} maxLength={30} />
        <TextField label="ایمیل فروشگاه" name="contactEmail" value={form.contactEmail} onChange={change} maxLength={254} inputType="email" />
      </div>
      <TextField label="متن کوتاه کنار لوگو در سربرگ" name="headerText" value={form.headerText} onChange={change} maxLength={180} />
      <fieldset className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 sm:grid-cols-2"><legend className="px-2 text-sm font-semibold text-zinc-200">نمایش بخش‌های صفحه اصلی</legend><label className="flex items-center gap-3 text-sm text-zinc-300"><input type="checkbox" checked={form.showPopularShowcase !== false} onChange={(event) => setForm((old) => ({ ...old, showPopularShowcase: event.target.checked }))} className="h-4 w-4 accent-cyan-500" />نمایش بهترین محصولات</label><label className="flex items-center gap-3 text-sm text-zinc-300"><input type="checkbox" checked={form.showDiscountShowcase !== false} onChange={(event) => setForm((old) => ({ ...old, showDiscountShowcase: event.target.checked }))} className="h-4 w-4 accent-cyan-500" />نمایش محصولات تخفیف‌دار</label></fieldset>
      <div className="grid gap-4 lg:grid-cols-2">{imageField("لوگوی اصلی سربرگ", "logoFile", "logoUrl")}{imageField("لوگوی فوتر", "footerLogoFile", "footerLogoUrl")}</div>
      <TextField label="متن معرفی کنار لوگو در فوتر" name="footerAbout" value={form.footerAbout} onChange={change} multiline maxLength={1000} />
      <div className="grid gap-4 sm:grid-cols-2"><TextField label="نشانی فروشگاه" name="storeAddress" value={form.storeAddress} onChange={change} maxLength={500} /><TextField label="لینک نقشه (HTTPS)" name="mapUrl" value={form.mapUrl} onChange={change} maxLength={2048} /></div>
      <fieldset className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <div className="flex items-center justify-between gap-3"><legend className="text-sm font-semibold text-zinc-200">مزیت‌های فروشگاه در صفحه اصلی</legend><button type="button" onClick={addBenefit} disabled={form.storeBenefits.length >= 6} className="rounded-lg bg-cyan-800 px-3 py-2 text-xs font-semibold disabled:opacity-40">افزودن مورد</button></div>
        <p className="text-xs text-zinc-500">حداکثر ۶ مورد؛ فقط مزیت‌هایی را ثبت کن که واقعاً در فروشگاه ارائه می‌شوند.</p>
        {form.storeBenefits.map((item, index) => <div key={index} className="grid gap-2 sm:grid-cols-[80px_1fr_2fr_auto]">
          <input aria-label="نماد" value={item.icon} onChange={(event) => updateBenefit(index, "icon", event.target.value)} maxLength={4} className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-center text-white" />
          <input aria-label="عنوان مزیت" value={item.title} onChange={(event) => updateBenefit(index, "title", event.target.value)} maxLength={50} placeholder="عنوان" className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white" />
          <input aria-label="توضیح مزیت" value={item.detail} onChange={(event) => updateBenefit(index, "detail", event.target.value)} maxLength={100} placeholder="توضیح کوتاه" className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white" />
          <button type="button" onClick={() => removeBenefit(index)} className="rounded-lg border border-red-900 px-3 py-2 text-xs text-red-300">حذف</button>
        </div>)}
      </fieldset>
      <fieldset className="rounded-xl border border-zinc-800 bg-zinc-950 p-4"><legend className="px-2 text-sm font-semibold text-zinc-200">نمایش بخش‌های فوتر</legend><div className="grid gap-3 sm:grid-cols-2">{[["showFooterSocialLinks","شبکه‌های اجتماعی"],["showFooterContact","اطلاعات تماس"],["showFooterTrustBadges","مجوزها و نمادها"],["showFooterAboutLinks","لینک‌های راهنما"],["showFooterShippingLinks","لینک‌های رهگیری"],["showFooterCaption","متن کپی‌رایت"]].map(([key,label]) => <label key={key} className="flex items-center gap-3 text-sm text-zinc-300"><input type="checkbox" checked={form[key] !== false} onChange={(event) => setForm((old) => ({ ...old, [key]: event.target.checked }))} className="h-4 w-4 accent-cyan-500" />{label}</label>)}</div></fieldset>
      <TextField label="متن قوانین و شرایط استفاده (Markdown ساده)" name="legalContent" value={form.legalContent} onChange={change} multiline maxLength={20000} />
      <TextField label="متن انتهایی فوتر" name="footerCaption" value={form.footerCaption} onChange={change} maxLength={180} />
      {error && <p role="alert" className="rounded-lg bg-red-950/50 p-3 text-sm text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-lg bg-emerald-950/50 p-3 text-sm text-emerald-300">{message}</p>}
      <button disabled={saving} className="rounded-xl bg-cyan-600 px-6 py-3 font-bold text-white hover:bg-cyan-500 disabled:opacity-50">{saving ? "در حال ذخیره..." : "ذخیره تنظیمات سایت"}</button>
    </form>
  </main>;
}
