import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiMinus, FiPlus, FiTrash2, FiShoppingBag, FiArrowLeft, FiShield, FiTruck, FiRefreshCw } from "react-icons/fi";
import { useAuth } from "../context/useAuth";
import { useCart } from "../context/useCart";
import BackPage from "../components/BackPage";

const money = (value) => Number(value || 0).toLocaleString("fa-IR");

const Cart = () => {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const {
    items, totalItems, subtotal, updateCartItem, removeCartItem, clearCart,
    loading: cartLoading, initialized: cartInitialized, loadError: cartLoadError, refreshCart,
  } = useCart();
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");
  const cartItems = Array.isArray(items) ? items : [];

  useEffect(() => {
    if (authLoading || !isAuthenticated || cartInitialized || cartLoading) return;
    refreshCart().catch((requestError) => setError(requestError.message || "دریافت سبد خرید ناموفق بود."));
  }, [authLoading, isAuthenticated, cartInitialized, cartLoading, refreshCart]);

  const runAction = async (id, action) => {
    if (busyId !== null) return;
    try {
      setBusyId(id);
      setError("");
      await action();
    } catch (requestError) {
      console.error("Cart action error:", requestError);
      setError(requestError.message || "خطا در به‌روزرسانی سبد خرید.");
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading) {
    return <main dir="rtl" className="cart-page flex min-h-[55vh] items-center justify-center px-4" aria-busy="true"><div className="cart-loading-panel w-full max-w-3xl rounded-3xl border p-8"><div className="mb-5 h-7 w-40 animate-pulse rounded-lg bg-white/10" /><div className="h-28 animate-pulse rounded-2xl bg-white/[0.07]" /></div></main>;
  }

  if (!isAuthenticated) {
    return (
      <main dir="rtl" className="cart-page min-h-[70vh] px-4 py-14 text-white">
        <div className="cart-empty-panel mx-auto max-w-xl rounded-[2rem] border p-8 text-center sm:p-10">
          <div className="cart-empty-icon mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-3xl"><FiShoppingBag size={36} /></div>
          <h1 className="text-2xl font-black">سبد خریدت منتظرته</h1>
          <p className="mt-3 text-sm leading-7 opacity-75">برای ذخیره و ادامه خرید، وارد حساب کاربری‌ات شو.</p>
          <Link to="/login" state={{ from: { pathname: "/cart" } }} className="cart-primary-action mt-7 inline-flex items-center gap-2 rounded-2xl px-6 py-3 font-bold">ورود به حساب <FiArrowLeft /></Link>
        </div>
      </main>
    );
  }

  if (cartLoading || !cartInitialized) {
    return (
      <main dir="rtl" className="cart-page min-h-[65vh] px-4 py-10" aria-busy="true">
        <div className="mx-auto max-w-7xl">
          <div className="mb-8 h-9 w-36 animate-pulse rounded-lg bg-white/10" />
          <div className="grid gap-6 lg:grid-cols-[1fr_350px]">
            <div className="space-y-4">{[1,2,3].map((x)=><div key={x} className="cart-loading-panel h-40 animate-pulse rounded-3xl border" />)}</div>
            <div className="cart-loading-panel h-80 animate-pulse rounded-3xl border" />
          </div>
        </div>
      </main>
    );
  }

  if (cartItems.length === 0) {
    return (
      <main dir="rtl" className="cart-page min-h-[70vh] px-4 py-14 text-white">
        <div className="cart-empty-panel mx-auto max-w-xl rounded-[2rem] border p-8 text-center sm:p-10">
          <div className="cart-empty-icon mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-3xl"><FiShoppingBag size={36} /></div>
          <h1 className="text-2xl font-black">{cartLoadError ? "سبد خرید دریافت نشد" : "سبد خریدت خالی است"}</h1>
          <p className="mt-3 text-sm leading-7 opacity-75">{cartLoadError ? "اتصال به سرور برقرار نشد؛ اطلاعات سبد خرید حذف نشده است." : "هنوز محصولی انتخاب نکرده‌ای. از فروشگاه شروع کن."}</p>
          {(error || cartLoadError) && <p role="alert" className="mt-4 text-sm text-red-400">{error || cartLoadError}</p>}
          {cartLoadError && <button type="button" onClick={()=>{setError("");refreshCart().catch((e)=>setError(e.message||"دریافت سبد خرید ناموفق بود."));}} disabled={cartLoading} className="mt-5 inline-flex items-center gap-2 rounded-xl border border-white/15 px-5 py-2.5 text-sm font-bold"><FiRefreshCw /> تلاش دوباره</button>}
          <Link to="/" className="cart-primary-action mt-7 inline-flex items-center gap-2 rounded-2xl px-6 py-3 font-bold">رفتن به فروشگاه <FiArrowLeft /></Link>
        </div>
      </main>
    );
  }

  const isBusy = busyId !== null;
  return (
    <main dir="rtl" className="cart-page min-h-screen px-4 py-7 text-white sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-5"><BackPage fallback="/" /></div>
        <header className="cart-hero mb-7 flex flex-col gap-5 rounded-[2rem] border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7">
          <div className="flex items-center gap-4">
            <div className="cart-hero-icon flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl sm:h-16 sm:w-16"><FiShoppingBag size={27} /></div>
            <div>
              <p className="mb-1 text-xs font-bold tracking-widest opacity-65">PERSOONA / YOUR BAG</p>
              <h1 className="text-2xl font-black sm:text-3xl">سبد خرید</h1>
              <p className="mt-1 text-sm opacity-75">{money(totalItems)} کالا برای خرید انتخاب کرده‌ای</p>
            </div>
          </div>
          <button type="button" onClick={()=>{if(window.confirm("تمام کالاهای سبد خرید حذف شوند؟")) runAction("clear",()=>clearCart());}} disabled={isBusy} className="cart-clear-action inline-flex w-fit items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold disabled:opacity-40"><FiTrash2 /> خالی کردن سبد</button>
        </header>

        {(error || cartLoadError) && <div role="alert" className="mb-6 rounded-2xl border border-red-500/25 bg-red-500/10 p-4 text-sm text-red-300">{error || cartLoadError}</div>}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section aria-label="اقلام سبد خرید" className="space-y-4">
            {cartItems.map((item,index)=>{
              const productCode=item.productCode||"";
              const color=item.color||"";
              const quantity=Number(item.quantity||0);
              const maxQuantity=Math.max(Number(item.maxQuantity??item.availableQuantity??0),0);
              const image=Array.isArray(item.images)?item.images[0]||"": "";
              const rowBusy=busyId===item.id;
              return (
                <article key={item.id} className="cart-item-card rounded-[1.7rem] border p-4 sm:p-5">
                  <div className="flex flex-col gap-4 sm:flex-row">
                    <Link to={`/product/${productCode}`} className="cart-product-image mx-auto flex h-36 w-full max-w-[190px] shrink-0 items-center justify-center overflow-hidden rounded-2xl sm:mx-0 sm:h-36 sm:w-36">
                      {image?<img src={image} alt={item.title||"محصول"} loading={index===0?"eager":"lazy"} fetchPriority={index===0?"high":"auto"} decoding="async" className="h-full w-full object-contain p-3"/>:<FiShoppingBag size={34}/>}
                    </Link>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link to={`/product/${productCode}`} className="block truncate text-lg font-black transition hover:opacity-75">{item.title||productCode||"محصول"}</Link>
                          <p className="mt-1 text-xs opacity-60">کد محصول: {productCode||"—"}</p>
                          {color&&<p className="mt-3 text-xs opacity-75">رنگ انتخابی: <span className="cart-color-chip mr-1 inline-flex rounded-lg border px-2 py-1 font-bold">{color}</span></p>}
                        </div>
                        <button type="button" onClick={()=>runAction(item.id,()=>removeCartItem(productCode,color))} disabled={isBusy} aria-label="حذف محصول" className="cart-remove-action flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-35"><FiTrash2 size={18}/></button>
                      </div>
                      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
                        <div><p className="text-xs opacity-60">قیمت واحد</p><p className="mt-1 font-bold">{money(item.price)} <span className="text-xs font-normal opacity-60">تومان</span></p></div>
                        <div>
                          <p className="mb-2 text-xs opacity-60">تعداد</p>
                          <div className="cart-quantity-control flex w-fit items-center overflow-hidden rounded-xl border">
                            <button type="button" onClick={()=>runAction(item.id,()=>updateCartItem(productCode,quantity-1,color))} disabled={quantity<=1||isBusy} aria-label="کم کردن تعداد" className="flex h-10 w-10 items-center justify-center transition disabled:opacity-30"><FiMinus/></button>
                            <span className="flex h-10 min-w-12 items-center justify-center border-x px-3 font-black tabular-nums">{rowBusy?"…":money(quantity)}</span>
                            <button type="button" onClick={()=>runAction(item.id,()=>updateCartItem(productCode,quantity+1,color))} disabled={quantity>=maxQuantity||isBusy} aria-label="زیاد کردن تعداد" className="flex h-10 w-10 items-center justify-center transition disabled:opacity-30"><FiPlus/></button>
                          </div>
                          <p className="mt-1.5 text-[11px] opacity-50">حداکثر {money(maxQuantity)} عدد</p>
                        </div>
                        <div className="sm:text-left"><p className="text-xs opacity-60">جمع این کالا</p><p className="mt-1 text-lg font-black">{money(item.subtotal)} <span className="text-xs font-normal opacity-60">تومان</span></p></div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>

          <aside className="cart-summary-card rounded-[1.7rem] border p-5 sm:p-6 lg:sticky lg:top-24">
            <div className="mb-5 flex items-center justify-between"><h2 className="text-lg font-black">خلاصه سفارش</h2><span className="cart-summary-count rounded-lg px-2.5 py-1 text-xs font-bold">{money(totalItems)} کالا</span></div>
            <div className="space-y-4 border-b pb-5">
              <div className="flex justify-between gap-3 text-sm"><span className="opacity-65">مبلغ محصولات</span><strong>{money(subtotal)} تومان</strong></div>
              <div className="flex justify-between gap-3 text-sm"><span className="opacity-65">هزینه ارسال</span><span className="text-xs opacity-55">در مرحله بعد محاسبه می‌شود</span></div>
            </div>
            <div className="mt-5 flex items-end justify-between gap-3"><span className="font-bold">مبلغ فعلی سبد</span><strong className="text-xl font-black tabular-nums">{money(subtotal)} <span className="text-xs font-normal opacity-65">تومان</span></strong></div>
            <Link to="/checkout" className="cart-primary-action mt-6 flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-4 font-black transition hover:-translate-y-0.5">ادامه فرایند خرید <FiArrowLeft/></Link>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="cart-assurance flex items-center gap-2 rounded-xl p-3 text-xs"><FiShield size={17}/> پرداخت امن</div>
              <div className="cart-assurance flex items-center gap-2 rounded-xl p-3 text-xs"><FiTruck size={17}/> ارسال سفارش</div>
            </div>
            <Link to="/" className="mt-5 flex items-center justify-center gap-2 text-xs font-bold opacity-65 hover:opacity-100">ادامه خرید از فروشگاه <FiArrowLeft/></Link>
          </aside>
        </div>
      </div>
    </main>
  );
};

export default Cart;
