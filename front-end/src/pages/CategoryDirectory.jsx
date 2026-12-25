import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowLeft, FiGrid, FiRefreshCw } from "react-icons/fi";
import { getCategories } from "../services/api";

const CategoryDirectory = () => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const items = await getCategories();
      setCategories(Array.isArray(items) ? items : []);
    } catch (requestError) {
      setError(requestError?.message || "دریافت دسته‌بندی‌ها ناموفق بود.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getCategories()
      .then((items) => { if (active) setCategories(Array.isArray(items) ? items : []); })
      .catch((requestError) => { if (active) setError(requestError?.message || "دریافت دسته‌بندی‌ها ناموفق بود."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const roots = categories.filter((item) => item.parentId == null && !item.parent);
  const visible = roots.length ? roots : categories;

  return (
    <main dir="rtl" className="category-directory mx-auto min-h-[70vh] w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="category-directory-hero mb-8 flex items-center gap-4 rounded-[1.75rem] border p-6 sm:gap-6 sm:p-9">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 sm:h-16 sm:w-16"><FiGrid size={28} /></div>
        <div>
          <p className="mb-1 text-xs font-bold tracking-wide opacity-75">PERSOONA / CATEGORIES</p>
          <h1 className="text-2xl font-black sm:text-3xl">دسته‌بندی محصولات</h1>
          <p className="mt-2 text-sm">دسته موردنظرت را انتخاب کن و محصولاتش را ببین.</p>
        </div>
      </header>

      {loading ? (
        <section aria-label="در حال بارگذاری دسته‌بندی‌ها" aria-busy="true" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="category-directory-skeleton overflow-hidden rounded-3xl border p-3">
              <div className="h-56 animate-pulse rounded-2xl bg-white/10 sm:h-64 lg:h-72" />
              <div className="mt-4 h-5 w-2/3 animate-pulse rounded-lg bg-white/10" />
              <div className="mt-3 h-3 w-1/3 animate-pulse rounded-lg bg-white/[0.07]" />
            </div>
          ))}
        </section>
      ) : error ? (
        <div role="alert" className="category-directory-state flex flex-col items-center gap-4 rounded-3xl border p-10 text-center">
          <p className="font-bold">{error}</p>
          <button type="button" onClick={loadCategories} className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-bold text-slate-950"><FiRefreshCw /> تلاش دوباره</button>
        </div>
      ) : visible.length === 0 ? (
        <div className="category-directory-state rounded-3xl border p-12 text-center text-sm">هنوز دسته‌بندی‌ای ثبت نشده است.</div>
      ) : (
        <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((category) => (
            <Link key={category.id} to={`/category/${encodeURIComponent(category.slug)}`} className="category-directory-card group overflow-hidden rounded-3xl border p-3 transition duration-300 hover:-translate-y-1.5">
              <div className="category-directory-image relative flex h-56 items-center justify-center overflow-hidden rounded-[1.35rem] sm:h-64 lg:h-72">
                {category.image ? (
                  <img src={category.image} alt={category.name} loading="lazy" decoding="async" className="h-full w-full object-contain p-2 transition duration-500 group-hover:scale-105" />
                ) : <FiGrid size={54} strokeWidth={1.2} />}
                <span className="absolute bottom-3 left-3 flex h-10 w-10 items-center justify-center rounded-xl bg-black/20 text-white backdrop-blur-md"><FiArrowLeft size={18} /></span>
              </div>
              <div className="flex items-center justify-between gap-3 px-2 pb-2 pt-4">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-black">{category.name}</h2>
                  <p className="mt-1 text-xs opacity-70">{category.children?.length ? `${category.children.length.toLocaleString("fa-IR")} زیر دسته` : "مشاهده محصولات"}</p>
                </div>
                <FiArrowLeft className="shrink-0 transition-transform group-hover:-translate-x-1" />
              </div>
            </Link>
          ))}
        </section>
      )}
    </main>
  );
};

export default CategoryDirectory;
