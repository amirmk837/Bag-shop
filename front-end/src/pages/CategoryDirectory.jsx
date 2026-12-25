import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowLeft, FiGrid } from "react-icons/fi";
import { getCategories } from "../services/api";

const CategoryDirectory = () => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getCategories()
      .then((items) => { if (active) setCategories(Array.isArray(items) ? items : []); })
      .catch(() => { if (active) setError("دریافت دسته‌بندی‌ها ناموفق بود."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const roots = categories.filter((item) => !item.parentId && !item.parent);
  const visible = roots.length ? roots : categories;

  return (
    <main dir="rtl" className="category-directory mx-auto min-h-[65vh] w-full max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="category-directory-hero mb-8 rounded-[1.75rem] border p-6 sm:p-8">
        <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl"><FiGrid size={21} /></div>
        <h1 className="text-2xl font-black sm:text-3xl">دسته‌بندی محصولات</h1>
        <p className="mt-2 text-sm">محصول موردنظرت را از میان دسته‌ها پیدا کن.</p>
      </header>
      {loading ? (
        <div className="py-16 text-center text-sm">در حال دریافت دسته‌بندی‌ها...</div>
      ) : error ? (
        <div role="alert" className="py-16 text-center text-sm">{error}</div>
      ) : visible.length === 0 ? (
        <div className="py-16 text-center text-sm">هنوز دسته‌بندی‌ای ثبت نشده است.</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((category) => (
            <Link key={category.id} to={`/category/${category.slug}`} className="category-directory-card group flex min-h-28 items-center gap-4 rounded-2xl border p-4 transition hover:-translate-y-1">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl">
                {category.image ? <img src={category.image} alt="" className="h-full w-full object-contain" loading="lazy" /> : <FiGrid size={22} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-black">{category.name}</span>
                {category.children?.length > 0 && <span className="mt-1 block text-xs">{category.children.length.toLocaleString("fa-IR")} زیر دسته</span>}
              </span>
              <FiArrowLeft className="shrink-0 transition-transform group-hover:-translate-x-1" />
            </Link>
          ))}
        </div>
      )}
    </main>
  );
};

export default CategoryDirectory;
