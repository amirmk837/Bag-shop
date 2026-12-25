import { useLayoutEffect, useRef, useState } from "react";
import { FiShoppingCart, FiUser, FiHome, FiTag, FiGrid } from "react-icons/fi";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/useAuth";
import { useCart } from "../../context/useCart";
import { useSiteSettings } from "../../context/useSiteSettings";
import HamburgerMenu from "./HamburgerMenu";
import ThemeToggle from "../../components/ThemeToggle";

const navigation = [
  { to: "/", label: "خانه", icon: FiHome, end: true },
  { to: "/discounts", label: "تخفیف‌ها", icon: FiTag },
  { to: "/categories", label: "دسته‌بندی‌ها", icon: FiGrid },
];

const TopBar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationRef = useRef(null);
  const [activeIndicator, setActiveIndicator] = useState(null);
  const { user, loading } = useAuth();
  const { totalItems, lastAddAnimation } = useCart();
  const [displayedCartCount, setDisplayedCartCount] = useState(Number(totalItems || 0));
  const [incomingQuantity, setIncomingQuantity] = useState(0);
  const latestTotalItemsRef = useRef(Number(totalItems || 0));
  const cartAnimationActiveRef = useRef(false);

  useLayoutEffect(() => {
    latestTotalItemsRef.current = Number(totalItems || 0);
    if (!cartAnimationActiveRef.current) setDisplayedCartCount(latestTotalItemsRef.current);
  }, [totalItems]);

  useLayoutEffect(() => {
    if (!lastAddAnimation?.id) return;
    const quantity = Math.max(1, Number(lastAddAnimation.quantity) || 1);
    cartAnimationActiveRef.current = true;
    setDisplayedCartCount(Math.max(0, latestTotalItemsRef.current - quantity));
    setIncomingQuantity(quantity);
    const timer = window.setTimeout(() => {
      cartAnimationActiveRef.current = false;
      setDisplayedCartCount(latestTotalItemsRef.current);
      setIncomingQuantity(0);
    }, 720);
    return () => window.clearTimeout(timer);
  }, [lastAddAnimation?.id]);
  const { siteSettings: site } = useSiteSettings();

  useLayoutEffect(() => {
    const nav = navigationRef.current;
    if (!nav) return undefined;
    const updateIndicator = () => {
      const activeLink = nav.querySelector('a[aria-current="page"]');
      if (!activeLink) { setActiveIndicator(null); return; }
      const navRect = nav.getBoundingClientRect();
      const linkRect = activeLink.getBoundingClientRect();
      setActiveIndicator({ right: navRect.right - linkRect.right, width: linkRect.width });
    };
    updateIndicator();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateIndicator) : null;
    observer?.observe(nav);
    Array.from(nav.querySelectorAll("a")).forEach((link) => observer?.observe(link));
    window.addEventListener("resize", updateIndicator);
    return () => { observer?.disconnect(); window.removeEventListener("resize", updateIndicator); };
  }, [location.pathname]);

  const cartCount = Number(displayedCartCount || 0);
  const showCart = !loading && user?.role !== "ADMIN";
  const accountPath = !user ? "/login" : user.role === "ADMIN" ? "/admin" : "/account";

  return (
    <div className="container mx-auto w-full px-3 sm:px-5 xl:px-8">
      <div
        dir="rtl"
        className="grid min-h-[76px] grid-cols-[auto_1fr] items-center gap-3 py-3 sm:min-h-[88px] sm:gap-5 lg:grid-cols-[minmax(170px,1fr)_auto_minmax(190px,1fr)] lg:gap-6 lg:py-4"
      >
        <Link
          to="/"
          aria-label={`صفحه اصلی ${site?.storeName || "Persoona"}`}
          className="group flex min-w-0 items-center gap-2.5 rounded-2xl p-1 transition hover:bg-white/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:gap-3"
        >
          <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-300/20 bg-gradient-to-br from-cyan-300/15 via-sky-400/10 to-violet-400/15 shadow-[0_0_24px_rgba(34,211,238,0.10)] sm:h-12 sm:w-12">
            <img
              src={site?.logoUrl ? `${(import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "")}${site.logoUrl}` : "/images/brand-logo.svg"}
              alt=""
              className="h-8 w-8 object-contain sm:h-10 sm:w-10"
            />
          </span>
          <span className="min-w-0 truncate text-right text-sm font-black tracking-wide text-white sm:text-base lg:text-lg">
            {site?.storeName || "Persoona"}
          </span>
        </Link>

        <nav ref={navigationRef} aria-label="ناوبری اصلی" className="relative hidden items-center gap-1 rounded-2xl border border-white/[0.07] bg-slate-950/35 p-1.5 shadow-inner shadow-black/20 lg:flex">
          <span key={location.pathname} aria-hidden="true" className="header-active-glow pointer-events-none absolute bottom-1.5 top-1.5 rounded-xl" style={activeIndicator ? { right: activeIndicator.right, width: activeIndicator.width, opacity: 1 } : { opacity: 0 }} />
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `group relative flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-[13px] font-semibold transition-all duration-200 xl:px-4 ${isActive
                  ? "text-cyan-100"
                  : "text-slate-300 hover:bg-white/[0.07] hover:text-white"
                }`
              }
            >
              <Icon className="text-base opacity-80" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-2">
          <HamburgerMenu />
          <ThemeToggle />

          {!loading && (
            <Link
              to={accountPath}
              aria-label={user ? "رفتن به حساب کاربری" : "ورود به حساب کاربری"}
              title={user ? "حساب کاربری" : "ورود"}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.035] text-slate-300 transition hover:border-cyan-200/20 hover:bg-cyan-300/10 hover:text-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 sm:h-11 sm:w-11"
            >
              <FiUser size={20} />
            </Link>
          )}

          {showCart && (
            <button
              type="button"
              onClick={() => navigate("/cart")}
              aria-label="سبد خرید"
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-200/15 bg-gradient-to-br from-cyan-300/10 to-violet-400/10 text-cyan-100 transition hover:border-cyan-200/35 hover:from-cyan-300/20 hover:to-violet-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60 sm:h-11 sm:w-11"
            >
              <FiShoppingCart size={20} />
              {cartCount > 0 && (
                <span className="absolute -left-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full border-2 border-[#0b1423] bg-cyan-300 px-1 text-[10px] font-black leading-none text-slate-950">
                  {cartCount > 99 ? "99+" : cartCount}
                </span>
              )}
              {incomingQuantity > 0 && <span key={lastAddAnimation?.id} aria-hidden="true" className="cart-badge-incoming absolute -left-1 top-5 z-10 rounded-full bg-violet-400 px-1.5 py-0.5 text-[10px] font-black text-slate-950 shadow-lg">{incomingQuantity.toLocaleString("fa-IR")}+</span>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default TopBar;
