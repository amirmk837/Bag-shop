import TopBar from "./TopBar";

const Header = () => {
  return (
    <header
      className="
        site-header-shell sticky top-0 z-50 isolate w-full overflow-visible
        border-b border-cyan-200/10
        bg-[linear-gradient(112deg,rgba(8,15,29,0.98)_0%,rgba(12,25,43,0.98)_48%,rgba(13,17,37,0.98)_100%)]
        shadow-[0_14px_38px_rgba(0,0,0,0.28)]
        backdrop-blur-2xl
      "
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute -right-24 -top-28 h-64 w-64 rounded-full bg-cyan-400/[0.10] blur-[90px]" />
        <div className="absolute -left-20 -top-32 h-64 w-64 rounded-full bg-violet-500/[0.10] blur-[100px]" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-cyan-200/50 to-transparent" />
      </div>

      <TopBar />

      <div className="hidden border-t border-white/[0.055] lg:block">
        <div className="container mx-auto flex items-center justify-between px-8 py-2 text-[11px] text-slate-400">
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_9px_rgba(103,232,249,0.8)]" />
            کیف، کوله‌پشتی و اکسسوری‌های روزمره
          </span>
          <span className="text-slate-500">خرید آنلاین از فروشگاه پرسونا</span>
          <span className="font-medium text-cyan-100/75">ارسال سفارش به سراسر ایران</span>
        </div>
      </div>
    </header>
  );
};

export default Header;
