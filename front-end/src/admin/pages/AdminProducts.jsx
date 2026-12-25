import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { deleteProduct, getProductsPage } from "../../services/api";
import FeedbackDialog from "../components/ui/FeedbackDialog";

const AdminProducts = () => {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState("");
  const [productToDelete, setProductToDelete] = useState(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [searchField, setSearchField] = useState("all");
  const [refreshKey, setRefreshKey] = useState(0);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 0 });

  // =================================================
  // دریافت محصولات
  // =================================================

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPagination((current) => ({ ...current, page: 1 }));
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    const loadProducts = async () => {
      try {
        setLoading(true);
        setError("");
        const result = await getProductsPage({
          page: pagination.page,
          limit: pagination.limit,
          search,
          searchField,
        });
        if (!active) return;
        setProducts(result.products);
        setPagination(result.pagination);
      } catch (error) {
        if (!active) return;
        console.error("Admin products error:", error);
        setError(error.message || "خطا در دریافت محصولات");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadProducts();
    return () => { active = false; };
  }, [pagination.page, pagination.limit, search, searchField, refreshKey]);

  // =================================================
  // حذف محصول
  // =================================================

  const handleDelete = async () => {
    if (!productToDelete) return;
    const productCode = productToDelete;
    try {
      setDeleting(productCode);
      await deleteProduct(productCode);
      setProducts((prev) => prev.filter((product) => product.productCode !== productCode));
      setRefreshKey((value) => value + 1);
      setProductToDelete(null);
    } catch (error) {
      console.error("Delete product error:", error);
      setError(error.message || "خطا در حذف محصول");
      setProductToDelete(null);
    } finally {
      setDeleting("");
    }
  };

  // =================================================
  // Loading
  // =================================================

  if (loading) {
    return (
      <div className="py-10 text-center text-zinc-400">
        در حال دریافت محصولات...
      </div>
    );
  }

  // =================================================
  // Error
  // =================================================

  if (error) {
    return <div className="py-10 text-center text-red-400">{error}</div>;
  }

  // =================================================
  // Render
  // =================================================

  return (
    <div dir="rtl">
      {/* ================================================= */}
      {/* Header */}
      {/* ================================================= */}

      <div
        className="
          mb-6
          flex
          flex-col
          gap-4
          sm:flex-row
          sm:items-center
          sm:justify-between
        "
      >
        <div>
          <h2 className="text-2xl font-bold">مدیریت محصولات</h2>

          <p className="mt-2 text-sm text-zinc-400">{Number(pagination.total).toLocaleString("fa-IR")} محصول</p>
        </div>

        {/* افزودن محصول */}

        <Link
          to="/admin/products/create"
          className="
            inline-flex
            items-center
            justify-center
            rounded-xl
            bg-white
            px-5
            py-3
            text-sm
            font-bold
            text-zinc-900
            transition
            hover:bg-zinc-200
          "
        >
          افزودن محصول
        </Link>
      </div>

      <div className="mb-5 grid gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:grid-cols-[minmax(0,1fr)_190px]">
        <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="جست‌وجوی نام، برند یا کد محصول در همه محصولات..." className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none focus:border-cyan-500" />
        <select value={searchField} onChange={(event) => { setSearchField(event.target.value); setPagination((current) => ({ ...current, page: 1 })); }} aria-label="محدوده جست‌وجوی محصولات" className="rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white">
          <option value="all">عنوان، برند و کد</option>
          <option value="title">عنوان محصول</option>
          <option value="brand">برند</option>
        </select>
      </div>

      {/* ================================================= */}
      {/* Empty */}
      {/* ================================================= */}

      {products.length === 0 ? (
        <div
          className="
            rounded-2xl
            border
            border-zinc-800
            bg-zinc-900
            p-10
            text-center
            text-zinc-500
          "
        >
          هیچ محصولی وجود ندارد.
        </div>
      ) : (
        /* ================================================= */
        /* Table */
        /* ================================================= */

        <div
          className="
            overflow-x-auto
            rounded-2xl
            border
            border-zinc-800
            bg-zinc-900
          "
        >
          <table className="w-full min-w-[950px] text-right">
            <thead className="bg-zinc-800/60">
              <tr>
                <th className="px-4 py-4">کد محصول</th>

                <th className="px-4 py-4">عنوان</th>

                <th className="px-4 py-4">برند</th>

                <th className="px-4 py-4">موجودی</th>

                <th className="px-4 py-4">قیمت</th>

                <th className="px-4 py-4">عملیات</th>
              </tr>
            </thead>

            <tbody>
              {products.map((product) => (
                <tr
                  key={product.productCode}
                  className="
                    border-t
                    border-zinc-800
                    transition
                    hover:bg-zinc-800/30
                  "
                >
                  {/* کد */}

                  <td className="px-4 py-4 font-medium">
                    {product.productCode}
                  </td>

                  {/* عنوان */}

                  <td className="max-w-[280px] px-4 py-4">
                    <span
                      className="
                        block
                        truncate
                        text-zinc-300
                      "
                      title={product.title || product.productCode}
                    >
                      {product.title || product.productCode}
                    </span>
                  </td>

                  {/* برند */}

                  <td className="px-4 py-4 text-zinc-400">{product.brand}</td>

                  {/* موجودی */}

                  <td className="px-4 py-4">{product.count}</td>

                  {/* قیمت */}

                  <td className="px-4 py-4">
                    {Number(product.price || 0).toLocaleString("fa-IR")} تومان
                  </td>

                  {/* عملیات */}

                  <td className="px-4 py-4">
                    <div className="flex flex-wrap gap-2">
                      {/* ویرایش */}

                      <Link
                        to={`/admin/products/${product.productCode}/edit`}
                        className="
                          inline-flex
                          items-center
                          justify-center
                          rounded-lg
                          bg-zinc-800
                          px-3
                          py-2
                          text-sm
                          font-medium
                          text-white
                          transition
                          hover:bg-zinc-700
                        "
                      >
                        ویرایش
                      </Link>

                      {/* حذف */}

                      <button
                        type="button"
                        disabled={deleting === product.productCode}
                        onClick={() => setProductToDelete(product.productCode)}
                        className="
                          rounded-lg
                          bg-red-950/50
                          px-3
                          py-2
                          text-sm
                          font-medium
                          text-red-400
                          transition
                          hover:bg-red-950
                          disabled:cursor-not-allowed
                          disabled:opacity-50
                        "
                      >
                        {deleting === product.productCode
                          ? "در حال حذف..."
                          : "حذف"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
        <p className="text-sm text-zinc-400">صفحه {Number(pagination.page).toLocaleString("fa-IR")} از {Number(pagination.totalPages || 0).toLocaleString("fa-IR")}</p>
        <div className="flex gap-2">
          <button type="button" disabled={pagination.page <= 1 || loading} onClick={() => setPagination((current) => ({ ...current, page: current.page - 1 }))} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-white disabled:opacity-40">قبلی</button>
          <button type="button" disabled={pagination.page >= pagination.totalPages || loading || pagination.totalPages === 0} onClick={() => setPagination((current) => ({ ...current, page: current.page + 1 }))} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-white disabled:opacity-40">بعدی</button>
        </div>
      </div>
    <FeedbackDialog
      open={Boolean(productToDelete)}
      type="confirm"
      title="حذف محصول"
      message={`آیا از حذف محصول ${productToDelete || ""} مطمئن هستید؟`}
      confirmText={deleting ? "در حال حذف..." : "حذف محصول"}
      onConfirm={handleDelete}
      onClose={() => !deleting && setProductToDelete(null)}
    />
    </div>
  );
};

export default AdminProducts;
