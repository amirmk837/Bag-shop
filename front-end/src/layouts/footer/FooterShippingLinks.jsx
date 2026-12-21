import { useEffect, useState } from "react";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\\/+$/, "");

export default function FooterShippingLinks() {
  const [methods, setMethods] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_URL}/shipping-methods/active`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Shipping methods unavailable");
        const result = await response.json();
        return Array.isArray(result.items) ? result.items : [];
      })
      .then((items) => {
        if (controller.signal.aborted) return;
        setMethods(items.filter((item) => {
          if (typeof item.trackingUrl !== "string" || !item.trackingUrl.trim()) return false;
          try {
            return new URL(item.trackingUrl.replaceAll("{trackingCode}", "TRACKING-CODE")).protocol === "https:";
          } catch {
            return false;
          }
        }));
      })
      .catch((error) => {
        if (error.name !== "AbortError") console.error("Shipping tracking links:", error);
      });

    return () => controller.abort();
  }, []);

  if (!methods.length) return null;

  return (
    <nav aria-label="پیگیری مرسوله" className="mt-7 border-t border-white/10 pt-5">
      <h2 className="text-sm font-bold text-white">پیگیری مرسوله</h2>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        {methods.map((method) => {
          const url = method.trackingUrl.replaceAll("{trackingCode}", "");
          return (
            <li key={method.id}>
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm text-zinc-400 transition hover:text-cyan-400 focus-visible:outline-none focus-visible:underline">
                رهگیری از طریق {method.name}
              </a>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-zinc-500">برای رهگیری سفارش، کد مرسوله را در وب‌سایت شرکت حمل‌ونقل وارد کنید.</p>
    </nav>
  );
}
