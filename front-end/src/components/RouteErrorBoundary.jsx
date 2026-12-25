import { Component } from "react";

export default class RouteErrorBoundary extends Component {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error, info) { console.error("Route render error:", error, info); }
  render() {
    if (this.state.hasError) return (
      <main dir="rtl" className="flex min-h-[55vh] flex-col items-center justify-center gap-4 px-4 py-12 text-center text-white" role="alert">
        <h1 className="text-xl font-black">بارگذاری این صفحه با مشکل مواجه شد</h1>
        <p className="max-w-lg text-sm leading-7 text-zinc-400">اطلاعات صفحه به‌درستی نمایش داده نشد. می‌توانید دوباره تلاش کنید یا به صفحه اصلی برگردید.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-cyan-600 px-5 py-3 font-bold text-white">تلاش مجدد</button>
          <a href="/" className="rounded-xl border border-zinc-700 px-5 py-3 font-bold text-zinc-200">صفحه اصلی</a>
        </div>
      </main>
    );
    return this.props.children;
  }
}
