import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import {
  FiArrowRight,
  FiCheckCircle,
  FiMapPin,
  FiSave,
  FiTruck,
  FiCreditCard,
  FiPackage,
  FiEdit2,
  FiChevronLeft,
} from "react-icons/fi";

import { useAuth } from "../context/useAuth";
import { useCart } from "../context/useCart";
import {
  getAddress,
  saveAddress,
} from "../services/addressApi";
import {
  getBankTransferAccounts,
  getBankTransferSettings,
  getZarinpalAvailability,
  startBankTransfer,
  startPayment,
  submitBankTransferReceipt,
} from "../services/paymentApi";
import BackPage from "../components/BackPage";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const PAYMENT_FLOW_READY = import.meta.env.VITE_PAYMENT_FLOW_READY === "true";

const initialAddress = {
  recipientName: "",
  recipientPhone: "",
  province: "",
  city: "",
  addressLine: "",
  postalCode: "",
  plateNumber: "",
  unitNumber: "",
};

const ADDRESS_FIELDS = Object.keys(initialAddress);

const normalizeDigits = (value = "") =>
  String(value)
    .replace(/[۰-۹]/g, (digit) => "0123456789"["۰۱۲۳۴۵۶۷۸۹".indexOf(digit)])
    .replace(/[٠-٩]/g, (digit) => "0123456789"["٠١٢٣٤٥٦٧٨٩".indexOf(digit)]);

const normalizeAddress = (value) => {
  if (!value || typeof value !== "object") return null;

  const result = { ...initialAddress };

  for (const field of ADDRESS_FIELDS) {
    result[field] =
      value[field] === null || value[field] === undefined
        ? ""
        : String(value[field]);
  }

  if (
    !result.recipientName.trim() ||
    !result.recipientPhone.trim() ||
    !result.province.trim() ||
    !result.city.trim() ||
    !result.addressLine.trim() ||
    !result.postalCode.trim()
  ) {
    return null;
  }

  return result;
};

const formatPrice = (value) =>
  `${Math.max(0, Number(value) || 0).toLocaleString("fa-IR")} تومان`;

const getErrorMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

const fingerprintCheckoutAddress = (address) => {
  const input = JSON.stringify(address ?? null);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
};

export default function Checkout() {
  const location = useLocation();
  const auth = useAuth();
  const cartContext = useCart();

  const user = auth?.user;
  const authLoading = Boolean(auth?.loading);

  const cartItems =
    cartContext?.items ??
    cartContext?.cartItems ??
    cartContext?.cart?.items ??
    [];

  const subtotal = Number(
    cartContext?.subtotal ??
      cartItems.reduce(
        (total, item) =>
          total +
          Number(item.price ?? item.product?.price ?? 0) *
            Number(item.quantity ?? 1),
        0,
      ),
  );

  const cartRequestLoading = Boolean(cartContext?.loading);
  const cartLoading = Boolean(cartRequestLoading || !cartContext?.initialized);
  const refreshCart = cartContext?.refreshCart;
  const cartInitialized = Boolean(cartContext?.initialized);
  const cartLoadError = cartContext?.loadError || "";

  const [address, setAddress] = useState(null);
  const [form, setForm] = useState({ ...initialAddress });
  const [addressLoading, setAddressLoading] = useState(true);
  const [addressEditorOpen, setAddressEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [shippingMethods, setShippingMethods] = useState([]);
  const [shippingMethodId, setShippingMethodId] = useState("");
  const [shippingLoading, setShippingLoading] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState(PAYMENT_FLOW_READY ? "ZARINPAL" : "BANK_TRANSFER");
  const [zarinpalAvailable, setZarinpalAvailable] = useState(false);
  const [zarinpalAvailabilityLoading, setZarinpalAvailabilityLoading] = useState(PAYMENT_FLOW_READY);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [selectedBankAccountId, setSelectedBankAccountId] = useState("");
  const [bankAccountsLoading, setBankAccountsLoading] = useState(true);
  const [reviewHoursText, setReviewHoursText] = useState("رسیدها توسط مدیریت در ساعات کاری بررسی می‌شوند.");
  const transferSession = null;
  const transferDetailsRef = useRef(null);
  const placingOrderLockRef = useRef(false);
  const checkoutIdempotencyRef = useRef({ signature: "", key: "" });
  const [copiedCardNumber, setCopiedCardNumber] = useState(false);
  const [transferNow, setTransferNow] = useState(0);
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptNote, setReceiptNote] = useState("");
  const [receiptSubmitting, setReceiptSubmitting] = useState(false);
  const [receiptSubmitted, setReceiptSubmitted] = useState(false);
  const [receiptCountdown, setReceiptCountdown] = useState(10);

  const [placingOrder, setPlacingOrder] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const hasAddress = Boolean(address);

  const hasUnsavedAddressChanges =
    hasAddress &&
    ADDRESS_FIELDS.some(
      (field) => String(form[field] ?? "") !== String(address[field] ?? ""),
    );

  const selectedShippingMethod = shippingMethods.find(
    (method) => String(method.id) === String(shippingMethodId),
  );

  const getCheckoutIdempotencyKey = useCallback((provider, accountId = null) => {
    const signature = JSON.stringify({
      userId: user?.id ?? null,
      provider,
      shippingMethodId: selectedShippingMethod?.id ?? null,
      shippingPrice: String(selectedShippingMethod?.price ?? ""),
      accountId,
      cart: cartItems.map((item) => ({
        id: item.id ?? null,
        productId: item.productId ?? item.product?.id ?? item.productCode ?? null,
        quantity: Number(item.quantity ?? 1),
        color: item.color ?? "",
        unitPrice: String(item.discountedPrice ?? item.product?.discountedPrice ?? item.price ?? item.product?.price ?? ""),
      })),
      addressFingerprint: fingerprintCheckoutAddress(address),
    });
    if (checkoutIdempotencyRef.current.signature !== signature) {
      let persisted = null;
      try {
        persisted = JSON.parse(window.sessionStorage.getItem("persoona.checkout.idempotency.v1") || "null");
      } catch {
        // A storage read failure falls back to an in-memory key.
      }
      let key = persisted?.signature === signature && typeof persisted?.key === "string"
        ? persisted.key
        : "";
      if (!key) {
        if (typeof window.crypto?.randomUUID !== "function") {
          throw new Error("برای پرداخت امن، مرورگر را به‌روزرسانی کنید.");
        }
        key = window.crypto.randomUUID();
      }
      checkoutIdempotencyRef.current = { signature, key };
      try {
        window.sessionStorage.setItem("persoona.checkout.idempotency.v1", JSON.stringify({ signature, key }));
      } catch {
        // The in-memory key still protects retries during this page session.
      }
    }
    return checkoutIdempotencyRef.current.key;
  }, [user?.id, selectedShippingMethod?.id, selectedShippingMethod?.price, cartItems, address]);

  const shippingCost = selectedShippingMethod
    ? Number(selectedShippingMethod.price)
    : 0;

  const productSubtotal = Number.isFinite(subtotal) ? Math.max(0, subtotal) : 0;

  const finalTotal = productSubtotal + shippingCost;

  const canPlaceOrder =
    (paymentMethod === "ZARINPAL"
      ? PAYMENT_FLOW_READY && !zarinpalAvailabilityLoading && zarinpalAvailable
      : (!bankAccountsLoading && bankAccounts.length > 0 && Boolean(selectedBankAccountId))) &&
    hasAddress &&
    !hasUnsavedAddressChanges &&
    Boolean(selectedShippingMethod) &&
    !shippingLoading &&
    !placingOrder &&
    !cartLoading &&
    !cartLoadError &&
    cartItems.length > 0 &&
    !transferSession;

  const loadAddress = useCallback(async () => {
    setAddressLoading(true);

    try {
      const result = await getAddress();
      const payload = result?.data ?? result;
      const rawAddress = payload?.address ?? payload?.data?.address ?? payload;

      const normalizedAddress = normalizeAddress(rawAddress);

      if (normalizedAddress) {
        setAddress(normalizedAddress);
        setForm(normalizedAddress);
        setAddressEditorOpen(false);
      } else {
        setAddress(null);
        setForm({ ...initialAddress });
        setAddressEditorOpen(true);
      }
    } catch (err) {
      setAddress(null);
      setForm({ ...initialAddress });
      setAddressEditorOpen(true);
      setError(getErrorMessage(err, "دریافت آدرس با خطا مواجه شد."));
    } finally {
      setAddressLoading(false);
    }
  }, [setError]);

  const loadShippingMethods = useCallback(async () => {
    setShippingLoading(true);

    try {
      const response = await fetch(`${API_URL}/shipping-methods/active`, {
        method: "GET",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.message || "دریافت روش‌های ارسال ناموفق بود.");
      }

      const payload = data?.data ?? data;

      // پاسخ API می‌تواند آرایه یا شیء دارای items باشد.
      const methods = Array.isArray(payload)
        ? payload
        : (payload?.items ?? payload?.shippingMethods ?? payload?.methods);

      if (!Array.isArray(methods)) {
        throw new Error("ساختار پاسخ روش‌های ارسال معتبر نیست.");
      }

      const validMethods = methods.filter((method) => {
        const id = Number(method.id);
        const price = Number(method.price);

        return (
          Number.isSafeInteger(id) &&
          id > 0 &&
          Number.isSafeInteger(price) &&
          price >= 0 &&
          method.isActive !== false
        );
      });

      setShippingMethods(validMethods);

      setShippingMethodId((currentId) => {
        const currentExists = validMethods.some(
          (method) => String(method.id) === String(currentId),
        );

        return currentExists
          ? currentId
          : validMethods.length
            ? String(validMethods[0].id)
            : "";
      });
    } catch (err) {
      setShippingMethods([]);
      setShippingMethodId("");
      setError(getErrorMessage(err, "دریافت روش‌های ارسال با خطا مواجه شد."));
    } finally {
      setShippingLoading(false);
    }
  }, [setError]);

  useEffect(() => {
    if (authLoading) return;

    let cancelled = false;

    const initializeCheckout = async () => {
      await Promise.resolve();

      if (cancelled) return;

      if (!user) {
        setAddressLoading(false);
        setShippingLoading(false);
        return;
      }

      loadAddress();
      loadShippingMethods();
      // حساب مقصد و متن ساعات بررسی مستقل هستند؛ اختلال متن توضیحات نباید
      // روش کارت‌به‌کارت را غیرفعال کند.
      getBankTransferAccounts()
        .then((items) => {
          if (cancelled) return;
          const accounts = Array.isArray(items) ? items : [];
          setBankAccounts(accounts);
          setSelectedBankAccountId((currentId) => {
            const currentIsActive = accounts.some(
              (account) => String(account.id) === String(currentId),
            );
            return currentIsActive
              ? String(currentId)
              : accounts[0]
                ? String(accounts[0].id)
                : "";
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setBankAccounts([]);
          setSelectedBankAccountId("");
          setError(getErrorMessage(err, "دریافت حساب‌های مقصد کارت‌به‌کارت ناموفق بود."));
        })
        .finally(() => {
          if (!cancelled) setBankAccountsLoading(false);
        });

      getBankTransferSettings()
        .then((hours) => {
          if (!cancelled && typeof hours === "string" && hours.trim()) {
            setReviewHoursText(hours);
          }
        })
        .catch(() => {
          // The configured fallback remains visible; account availability is independent.
        });

      if (!cartInitialized && !cartRequestLoading && refreshCart) {
        refreshCart().catch((err) => {
          if (!cancelled) {
            setError(getErrorMessage(err, "دریافت سبد خرید ناموفق بود."));
          }
        });
      }
    };

    void initializeCheckout();

    return () => {
      cancelled = true;
    };
  }, [
    authLoading,
    user,
    loadAddress,
    loadShippingMethods,
    cartInitialized,
    cartRequestLoading,
    refreshCart,
  ]);

  useEffect(() => {
    if (authLoading || !user) return undefined;

    if (!PAYMENT_FLOW_READY) {
      setZarinpalAvailable(false);
      setZarinpalAvailabilityLoading(false);
      return undefined;
    }

    let cancelled = false;
    setZarinpalAvailabilityLoading(true);

    getZarinpalAvailability()
      .then(({ zarinpalAvailable: available }) => {
        if (cancelled) return;
        const enabled = available === true;
        setZarinpalAvailable(enabled);
        if (!enabled) {
          setPaymentMethod((current) => current === "ZARINPAL" ? "BANK_TRANSFER" : current);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setZarinpalAvailable(false);
        setPaymentMethod((current) => current === "ZARINPAL" ? "BANK_TRANSFER" : current);
      })
      .finally(() => {
        if (!cancelled) setZarinpalAvailabilityLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  const handleFormChange = (event) => {
    const { name, value } = event.target;

    setForm((current) => ({
      ...current,
      [name]: value,
    }));

    setError("");
    setSuccess("");
  };

  const handleSaveAddress = async (event) => {
    event.preventDefault();

    if (saving) return;

    const normalizedForm = Object.fromEntries(
      ADDRESS_FIELDS.map((field) => [
        field,
        normalizeDigits(form[field] ?? "").trim(),
      ]),
    );

    const requiredFields = [
      ["recipientName", "نام تحویل‌گیرنده"],
      ["recipientPhone", "شماره موبایل"],
      ["province", "استان"],
      ["city", "شهر"],
      ["addressLine", "نشانی کامل"],
      ["postalCode", "کد پستی"],
    ];

    const missingField = requiredFields.find(
      ([field]) => !normalizedForm[field],
    );

    if (missingField) {
      setError(`وارد کردن ${missingField[1]} الزامی است.`);
      return;
    }

    if (!/^09\d{9}$/.test(normalizedForm.recipientPhone)) {
      setError("شماره موبایل باید با 09 شروع شود و ۱۱ رقم باشد.");
      return;
    }

    if (!/^\d{10}$/.test(normalizedForm.postalCode)) {
      setError("کد پستی باید دقیقاً ۱۰ رقم باشد.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const result = await saveAddress(normalizedForm);
      const payload = result?.data ?? result;

      const savedAddress = normalizeAddress(
        payload?.address ?? payload?.data?.address ?? payload,
      );

      // اگر API پاسخ کامل آدرس نداد، از فرم اعتبارسنجی‌شده استفاده کن.
      const finalAddress = savedAddress ?? normalizedForm;

      setAddress(finalAddress);
      setForm(finalAddress);
      setAddressEditorOpen(false);
      setSuccess("آدرس با موفقیت ذخیره شد.");
    } catch (err) {
      setError(getErrorMessage(err, "ذخیره آدرس با خطا مواجه شد."));
    } finally {
      setSaving(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (placingOrderLockRef.current || placingOrder) return;

    setError("");
    setSuccess("");

    if (paymentMethod === "ZARINPAL" &&
        (!PAYMENT_FLOW_READY || zarinpalAvailabilityLoading || !zarinpalAvailable)) {
      setError("درگاه آنلاین در حال حاضر در تنظیمات سرور فعال نیست.");
      return;
    }

    if (paymentMethod === "BANK_TRANSFER") {
      if (!bankAccounts.length || !selectedBankAccountId) {
        setError("حساب مقصد کارت‌به‌کارت در دسترس نیست.");
        return;
      }
      if (!hasAddress || hasUnsavedAddressChanges || !selectedShippingMethod || cartLoading || !cartItems.length) {
        setError("ابتدا آدرس، روش ارسال و سبد خرید را بررسی کنید.");
        return;
      }
      placingOrderLockRef.current = true;
      setPlacingOrder(true);
      try {
        const result = await startBankTransfer({
          shippingMethodId: selectedShippingMethod.id,
          accountId: selectedBankAccountId,
          idempotencyKey: getCheckoutIdempotencyKey("BANK_TRANSFER", selectedBankAccountId),
        });
        window.location.assign(`/payment/bank-transfer?checkoutId=${encodeURIComponent(result.checkoutAttemptId)}`);
        return;
      } catch (err) {
        setError(getErrorMessage(err, "شروع پرداخت کارت‌به‌کارت ناموفق بود."));
      } finally {
        placingOrderLockRef.current = false;
        setPlacingOrder(false);
      }
      return;
    }

    if (!hasAddress) {
      setError("ابتدا آدرس تحویل را ثبت کنید.");
      setAddressEditorOpen(true);
      return;
    }

    if (hasUnsavedAddressChanges) {
      setError("تغییرات آدرس را ابتدا ذخیره کنید.");
      setAddressEditorOpen(true);
      return;
    }

    if (!selectedShippingMethod) {
      setError("یک روش ارسال معتبر انتخاب کنید.");
      return;
    }

    if (cartLoading || cartItems.length === 0) {
      setError("سبد خرید خالی است یا هنوز بارگذاری نشده است.");
      return;
    }

    placingOrderLockRef.current = true;
    setPlacingOrder(true);

    try {
      const result = await startPayment({
        shippingMethodId: selectedShippingMethod.id,
        idempotencyKey: getCheckoutIdempotencyKey("ZARINPAL"),
      });

      // The order does not exist until the server confirms the provider payment.
      if (!result.paymentUrl) {
        window.location.assign(`/payment/result?checkoutId=${encodeURIComponent(result.checkoutAttemptId)}`);
        return;
      }

      const parsedUrl = new URL(result.paymentUrl);
      const isLocalhost = ["localhost", "127.0.0.1"].includes(parsedUrl.hostname);
      if (parsedUrl.protocol !== "https:" && !(isLocalhost && parsedUrl.protocol === "http:")) {
        throw new Error("لینک پرداخت باید از اتصال امن HTTPS باشد.");
      }
      window.location.assign(parsedUrl.href);
    } catch (err) {
      setError(getErrorMessage(err, "شروع فرایند پرداخت با خطا مواجه شد."));
      placingOrderLockRef.current = false;
      setPlacingOrder(false);
    }
  };

  useEffect(() => {
    if (!receiptSubmitted || receiptCountdown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setReceiptCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [receiptSubmitted, receiptCountdown]);

  useEffect(() => {
    if (!receiptSubmitted || receiptCountdown > 0) return;
    window.location.replace("/account/orders");
  }, [receiptSubmitted, receiptCountdown]);
  useEffect(() => {
    if (!transferSession) return;
    const frame = window.requestAnimationFrame(() => {
      transferDetailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [transferSession]);

  useEffect(() => {
    if (!transferSession?.receiptDeadlineAt || receiptSubmitted) return undefined;
    const initialUpdate = window.setTimeout(() => setTransferNow(Date.now()), 0);
    const timer = window.setInterval(() => setTransferNow(Date.now()), 1000);
    return () => {
      window.clearTimeout(initialUpdate);
      window.clearInterval(timer);
    };
  }, [transferSession?.receiptDeadlineAt, receiptSubmitted]);

  const receiptSecondsLeft = transferSession?.receiptDeadlineAt
    ? Math.max(0, Math.ceil((new Date(transferSession.receiptDeadlineAt).getTime() - transferNow) / 1000))
    : null;
  const receiptDeadlineExpired = receiptSecondsLeft === 0;
  const receiptTimeLabel = receiptSecondsLeft === null ? "" :
    new Intl.NumberFormat("fa-IR", { minimumIntegerDigits: 2 }).format(Math.floor(receiptSecondsLeft / 60)) + ":" +
    new Intl.NumberFormat("fa-IR", { minimumIntegerDigits: 2 }).format(receiptSecondsLeft % 60);

  const handleReceiptSubmit = async (event) => {
    event.preventDefault();
    if (!transferSession || !receiptFile || receiptSubmitting) return;
    setReceiptSubmitting(true);
    setError("");
    setSuccess("");
    try {
      await submitBankTransferReceipt(transferSession.paymentId, receiptFile, receiptNote);
      setReceiptSubmitted(true);
      setReceiptCountdown(10);
      setSuccess("");
    } catch (err) {
      setError(getErrorMessage(err, "ثبت رسید ناموفق بود."));
    } finally {
      setReceiptSubmitting(false);
    }
  };

  if (authLoading) {
    return <PageMessage message="در حال بررسی حساب کاربری..." />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (receiptSubmitted && receiptCountdown <= 0) {
    return <PageMessage message="در حال انتقال به سفارش‌های شما..." />;
  }

  if (receiptSubmitted) {
    return (
      <main dir="rtl" className="flex min-h-[75vh] items-center justify-center px-4 py-12 text-white">
        <section className="w-full max-w-xl rounded-3xl border border-emerald-800/50 bg-zinc-900/90 p-7 text-center shadow-2xl shadow-emerald-950/20 sm:p-10">
          <div className="mx-auto mb-6 flex h-28 w-28 items-center justify-center rounded-full border-4 border-emerald-500/20 bg-emerald-500/10">
            <div className="flex h-20 w-20 flex-col items-center justify-center rounded-full border-2 border-emerald-400 text-emerald-300">
              <span className="text-3xl font-black tabular-nums">{receiptCountdown.toLocaleString("fa-IR")}</span>
              <span className="text-[10px]">ثانیه</span>
            </div>
          </div>
          <div className="mx-auto mb-5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full rounded-full bg-emerald-400 transition-all duration-1000" style={{ width: `${((10 - receiptCountdown) / 10) * 100}%` }} />
          </div>
          <h1 className="text-xl font-extrabold text-emerald-300 sm:text-2xl">رسید پرداخت ثبت شد</h1>
          <p className="mt-4 text-sm leading-8 text-zinc-200">رسید ثبت شده و در انتظار بررسی مدیر است. تا اعلام نتیجه، از پرداخت مجدد خودداری کنید.</p>
          <p className="mt-3 text-xs leading-6 text-zinc-400">نتیجه بررسی را می‌توانید در پنل کاربری و بخش سفارش‌های من مشاهده کنید.</p>
          {transferSession?.orderId && <p className="mt-4 text-xs text-zinc-500">شماره سفارش: {String(transferSession.orderId).toLocaleString("fa-IR")}</p>}
          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/account/orders" className="rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-500">مشاهده وضعیت در پنل کاربری</Link>
            <Link to="/" className="rounded-xl border border-zinc-700 px-6 py-3 text-sm font-bold text-zinc-200 transition hover:bg-zinc-800">بازگشت به صفحه اصلی</Link>
          </div>
          {receiptCountdown > 0 && <p className="mt-5 text-xs text-zinc-500">در حال ثبت نهایی اطلاعات... {receiptCountdown.toLocaleString("fa-IR")}</p>}
        </section>
      </main>
    );
  }

  if (cartLoading) {
    return <PageMessage message="در حال بارگذاری سبد خرید..." />;
  }

  if (cartLoadError && !cartItems.length) {
    return (
      <main dir="rtl" className="flex min-h-[60vh] items-center justify-center bg-cyan-950 px-4 text-white">
        <div className="w-full max-w-xl rounded-3xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <h1 className="text-xl font-bold">دریافت سبد خرید ناموفق بود</h1>
          <p role="alert" className="mt-3 text-sm leading-7 text-red-300">{cartLoadError}</p>
          <p className="mt-2 text-sm text-zinc-400">اطلاعات سبد خرید حذف نشده است. اتصال را بررسی و دوباره تلاش کنید.</p>
          <button type="button" onClick={() => refreshCart?.().catch(() => {})} disabled={cartRequestLoading} className="mt-6 rounded-xl bg-white px-5 py-3 font-bold text-zinc-900 disabled:opacity-50">
            تلاش دوباره
          </button>
          <Link to="/cart" className="mt-4 block text-sm text-zinc-400 hover:text-white">بازگشت به سبد خرید</Link>
        </div>
      </main>
    );
  }

  if (!cartItems.length) {
    return (
      <main
        dir="rtl"
        className="min-h-[60vh] bg-cyan-950 px-4 py-12 text-white"
      >
        <div className="mx-auto max-w-3xl rounded-3xl border border-zinc-800 bg-zinc-900 p-8 text-center sm:p-12">
          <FiPackage className="mx-auto mb-4 text-zinc-400" size={42} />
          <h1 className="text-xl font-bold">سبد خرید خالی است</h1>
          <p className="mt-3 text-sm text-zinc-400">
            برای ادامه خرید، ابتدا محصولی به سبد خرید اضافه کنید.
          </p>
          <Link
            to="/"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 font-semibold text-zinc-900 transition hover:bg-zinc-200"
          >
            بازگشت به فروشگاه
            <FiArrowRight />
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main dir="rtl" className="min-h-screen px-4 py-8 text-white sm:py-12">
      <div className="mx-auto max-w-7xl">
        <div className="mb-5"><BackPage fallback="/cart" /></div>
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              to="/"
              className="mb-4 inline-flex items-center gap-2 text-sm text-zinc-400 transition hover:text-white"
            >
              <FiArrowRight />
              بازگشت به فروشگاه
            </Link>
            <h1 className="text-2xl font-extrabold sm:text-3xl">تکمیل سفارش</h1>
            <p className="mt-2 text-sm text-zinc-400">
              آدرس تحویل، روش ارسال و مبلغ سفارش را بررسی کنید.
            </p>
          </div>
        </div>

        <div className="mb-8 grid grid-cols-3 gap-2 sm:gap-4">
          <Step number="۱" title="سبد خرید" completed />
          <Step number="۲" title="ارسال و آدرس" active />
          <Step number="۳" title="پرداخت" />
        </div>

        {(error || success) && (
          <div
            role="status"
            className={`mb-6 rounded-2xl border p-4 text-sm leading-7 ${
              error
                ? "border-red-900/70 bg-red-950/40 text-red-300"
                : "border-green-900/70 bg-green-950/30 text-green-300"
            }`}
          >
            {error || success}
            {cartLoadError && (
              <button
                type="button"
                onClick={() => refreshCart?.().catch(() => {})}
                disabled={cartRequestLoading}
                className="mt-3 block rounded-lg border border-zinc-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
              >
                تلاش دوباره برای دریافت سبد
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-6">
            {/* آدرس تحویل */}
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-5 sm:p-7">
              <SectionHeading
                icon={<FiMapPin size={21} />}
                title="آدرس تحویل سفارش"
                description="محل تحویل و مشخصات گیرنده را تعیین کنید."
              />

              {addressLoading ? (
                <LoadingLine text="در حال دریافت آدرس ذخیره‌شده..." />
              ) : (
                <>
                  {hasAddress && (
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/50 p-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <FiCheckCircle
                          className="mt-1 shrink-0 text-green-400"
                          size={19}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-white">
                            {address.recipientName}
                          </p>
                          <p className="mt-1 text-sm text-zinc-400">
                            {address.recipientPhone}
                          </p>
                          <p className="mt-1 text-sm text-zinc-400">
                            {address.province}، {address.city}
                          </p>

                          {!addressEditorOpen && (
                            <>
                              <p className="mt-2 break-words text-sm leading-7 text-zinc-400">
                                {address.addressLine}
                              </p>
                              <p className="mt-1 text-xs text-zinc-500">
                                کد پستی: {address.postalCode}
                              </p>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setAddressEditorOpen((open) => !open);
                          setError("");
                          setSuccess("");
                          if (addressEditorOpen && address) {
                            setForm(address);
                          }
                        }}
                        aria-expanded={addressEditorOpen}
                        className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 cursor-pointer"
                      >
                        <FiEdit2 size={15} />
                        {addressEditorOpen ? "بستن ویرایش" : "تغییر آدرس"}
                      </button>
                    </div>
                  )}

                  {!hasAddress && (
                    <p className="mb-5 rounded-xl border border-amber-900/60 bg-amber-950/20 p-3 text-sm leading-7 text-amber-200">
                      هنوز آدرسی ثبت نکرده‌اید. فرم زیر را تکمیل کنید.
                    </p>
                  )}

                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out ${
                      addressEditorOpen
                        ? "grid-rows-[1fr] opacity-100"
                        : "grid-rows-[0fr] opacity-0"
                    }`}
                    aria-hidden={!addressEditorOpen}
                  >
                    <div className="min-h-0 overflow-hidden">
                      <form
                        onSubmit={handleSaveAddress}
                        className="grid grid-cols-1 gap-4 pb-1 sm:grid-cols-2"
                        inert={!addressEditorOpen}
                      >
                        <Field
                          label="نام تحویل‌گیرنده"
                          name="recipientName"
                          value={form.recipientName}
                          onChange={handleFormChange}
                          placeholder="نام و نام خانوادگی"
                          required
                        />

                        <Field
                          label="شماره موبایل"
                          name="recipientPhone"
                          value={form.recipientPhone}
                          onChange={handleFormChange}
                          placeholder="09123456789"
                          inputMode="numeric"
                          required
                        />

                        <Field
                          label="استان"
                          name="province"
                          value={form.province}
                          onChange={handleFormChange}
                          placeholder="مثلاً تهران"
                          required
                        />

                        <Field
                          label="شهر"
                          name="city"
                          value={form.city}
                          onChange={handleFormChange}
                          placeholder="نام شهر"
                          required
                        />

                        <Field
                          label="کد پستی"
                          name="postalCode"
                          value={form.postalCode}
                          onChange={handleFormChange}
                          placeholder="۱۰ رقم بدون خط تیره"
                          inputMode="numeric"
                          required
                        />

                        <Field
                          label="پلاک"
                          name="plateNumber"
                          value={form.plateNumber}
                          onChange={handleFormChange}
                          placeholder="شماره پلاک"
                        />

                        <Field
                          label="واحد"
                          name="unitNumber"
                          value={form.unitNumber}
                          onChange={handleFormChange}
                          placeholder="شماره واحد"
                        />

                        <div className="sm:col-span-2">
                          <label
                            htmlFor="addressLine"
                            className="mb-2 block text-sm font-medium text-zinc-300"
                          >
                            نشانی کامل
                          </label>
                          <textarea
                            id="addressLine"
                            name="addressLine"
                            value={form.addressLine}
                            onChange={handleFormChange}
                            required
                            rows={3}
                            placeholder="خیابان، کوچه، خیابان فرعی و سایر جزئیات..."
                            className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm leading-7 text-white outline-none transition placeholder:text-zinc-600 focus:border-cyan-600 focus:ring-2 focus:ring-cyan-900/40"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <button
                            type="submit"
                            disabled={saving}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 font-bold text-zinc-900 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto cursor-pointer"
                          >
                            <FiSave size={17} />
                            {saving ? "در حال ذخیره..." : "ذخیره آدرس"}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>

                  {hasAddress && !addressEditorOpen && (
                    <p className="mt-3 text-xs leading-6 text-zinc-500">
                      برای ویرایش اطلاعات تحویل، گزینه تغییر آدرس را بزنید.
                    </p>
                  )}
                </>
              )}
            </section>

            {/* روش ارسال */}
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-5 sm:p-7">
              <SectionHeading
                icon={<FiTruck size={21} />}
                title="روش ارسال"
                description="روش مناسب ارسال سفارش خود را انتخاب کنید."
              />

              {shippingLoading ? (
                <LoadingLine text="در حال دریافت روش‌های ارسال..." />
              ) : shippingMethods.length === 0 ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/50 p-5 text-sm leading-7 text-zinc-400">
                  در حال حاضر روش ارسال فعالی دریافت نشد. اتصال API و فعال بودن
                  روش‌های ارسال در پنل مدیریت را بررسی کنید.
                  <button
                    type="button"
                    onClick={loadShippingMethods}
                    className="mt-3 block font-semibold text-white underline underline-offset-4"
                  >
                    تلاش مجدد
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {shippingMethods.map((method) => {
                    const selected =
                      String(method.id) === String(shippingMethodId);

                    return (
                      <label
                        key={method.id}
                        className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-4 transition ${
                          selected
                            ? "border-cyan-600 bg-cyan-950/40"
                            : "border-zinc-800 bg-zinc-950/40 hover:border-zinc-700"
                        }`}
                      >
                        <input
                          type="radio"
                          name="shippingMethod"
                          value={String(method.id)}
                          checked={selected}
                          onChange={() =>
                            setShippingMethodId(String(method.id))
                          }
                          className="h-4 w-4 accent-cyan-500"
                        />

                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-white">
                            {method.name}
                          </p>
                          {method.description && (
                            <p className="mt-1 text-xs leading-6 text-zinc-400">
                              {method.description}
                            </p>
                          )}
                        </div>

                        <span className="shrink-0 text-sm font-bold text-white">
                          {formatPrice(method.price)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>

            {/* روش پرداخت */}
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-5 sm:p-7">
              <SectionHeading icon={<FiCreditCard size={21} />} title="روش پرداخت" description="روش پرداخت سفارش را انتخاب کنید." />
              <div className="space-y-3">
                <label className={`flex items-start gap-3 rounded-2xl border p-4 ${paymentMethod === "BANK_TRANSFER" ? "border-cyan-600 bg-cyan-950/30" : "border-zinc-800 bg-zinc-950/40"} ${bankAccountsLoading || bankAccounts.length === 0 ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
                  <input type="radio" name="paymentMethod" value="BANK_TRANSFER" checked={paymentMethod === "BANK_TRANSFER"} onChange={() => setPaymentMethod("BANK_TRANSFER")} disabled={bankAccountsLoading || bankAccounts.length === 0} className="mt-1 accent-cyan-500" />
                  <span className="min-w-0 flex-1"><strong className="block text-sm">کارت‌به‌کارت</strong><span className="mt-1 block text-xs leading-6 text-zinc-400">واریز به حساب فروشگاه و ارسال تصویر رسید برای بررسی مدیر.</span></span>
                  <span className="text-xs text-zinc-400">{bankAccountsLoading ? "در حال بررسی..." : bankAccounts.length ? "فعال" : "حساب مقصد ثبت نشده"}</span>
                </label>
                <label className={`flex items-start gap-3 rounded-2xl border p-4 ${paymentMethod === "ZARINPAL" ? "border-cyan-600 bg-cyan-950/30" : "border-zinc-800 bg-zinc-950/40"} ${!PAYMENT_FLOW_READY || zarinpalAvailabilityLoading || !zarinpalAvailable ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
                  <input type="radio" name="paymentMethod" value="ZARINPAL" checked={paymentMethod === "ZARINPAL"} onChange={() => setPaymentMethod("ZARINPAL")} disabled={!PAYMENT_FLOW_READY || zarinpalAvailabilityLoading || !zarinpalAvailable} className="mt-1 accent-cyan-500" />
                  <span className="min-w-0 flex-1"><strong className="block text-sm">پرداخت آنلاین از طریق زرین‌پال</strong><span className="mt-1 block text-xs leading-6 text-zinc-400">پرداخت از طریق درگاه بانکی.</span></span>
                  <span className="text-xs text-zinc-400">{zarinpalAvailabilityLoading ? "در حال بررسی..." : zarinpalAvailable ? "فعال" : "غیرفعال"}</span>
                </label>
              </div>
              {paymentMethod === "BANK_TRANSFER" && bankAccounts.length > 0 && !transferSession && (
                <div className="mt-4 space-y-2">
                  <p className="text-xs font-semibold text-zinc-400">حساب مقصد را انتخاب کنید</p>
                  {bankAccounts.map((account) => (
                    <label key={account.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${String(account.id) === selectedBankAccountId ? "border-cyan-600 bg-cyan-950/30" : "border-zinc-800 bg-zinc-950/40"}`}>
                      <input type="radio" name="bankTransferAccount" checked={String(account.id) === selectedBankAccountId} onChange={() => setSelectedBankAccountId(String(account.id))} className="mt-1 accent-cyan-500" />
                      <span className="min-w-0 flex-1 text-sm"><strong className="block">{account.bankName} — {account.accountHolder}</strong><span dir="ltr" className="mt-1 block text-left text-xs tracking-wider text-zinc-400">{account.cardNumber}</span></span>
                    </label>
                  ))}
                </div>
              )}
            </section>

            {transferSession && (
              <section ref={transferDetailsRef} className="scroll-mt-24 rounded-3xl border border-cyan-800/60 bg-zinc-900 p-5 sm:p-7">
                <SectionHeading icon={<FiCreditCard size={21} />} title="اطلاعات واریز سفارش" description={`شماره سفارش: ${Number(transferSession.orderId).toLocaleString("fa-IR")}`} />
                <p className="mb-4 text-xs leading-6 text-zinc-400">ثبت سفارش و ارسال رسید در تمام ساعات شبانه‌روز امکان‌پذیر است؛ {reviewHoursText}</p>
                {receiptSecondsLeft !== null && (
                  <p className={receiptDeadlineExpired
                    ? "mb-4 rounded-xl border border-red-800/60 bg-red-950/30 p-3 text-sm font-semibold text-red-300"
                    : "mb-4 rounded-xl border border-amber-800/60 bg-amber-950/20 p-3 text-sm font-semibold text-amber-200"}>
                    {receiptDeadlineExpired
                      ? "مهلت ارسال رسید به پایان رسیده است؛ سفارش در حال لغو و بازگشت اقلام به سبد خرید است."
                      : "برای ارسال تصویر رسید " + receiptTimeLabel + " فرصت دارید. پس از ارسال رسید، محدودیت زمانی برداشته می‌شود."}
                  </p>
                )}
                <div className="rounded-2xl border border-zinc-700 bg-zinc-950 p-4">
                  <p className="text-xs text-zinc-400">مبلغ قابل واریز</p>
                  <p className="mt-2 text-2xl font-black text-white">{formatPrice(transferSession.amountToman)}</p>
                  {transferSession.bankName && <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                    <div><p className="text-xs text-zinc-500">بانک</p><p className="mt-1 font-semibold">{transferSession.bankName}</p></div>
                    <div><p className="text-xs text-zinc-500">صاحب حساب</p><p className="mt-1 font-semibold">{transferSession.accountHolder}</p></div>
                    <div className="sm:col-span-2"><p className="text-xs text-zinc-500">شماره کارت مقصد</p><div className="mt-2 flex flex-wrap items-center justify-between gap-3"><p dir="ltr" className="text-left text-lg font-bold tracking-wider">{transferSession.cardNumber}</p><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(String(transferSession.cardNumber || "").replace(/\s/g, "")); setCopiedCardNumber(true); window.setTimeout(() => setCopiedCardNumber(false), 1800); } catch { setError("کپی شماره کارت انجام نشد؛ شماره را دستی انتخاب کنید."); } }} className="rounded-lg border border-cyan-700/70 px-3 py-2 text-xs font-bold text-cyan-300 transition hover:bg-cyan-950/60">{copiedCardNumber ? "کپی شد" : "کپی شماره کارت"}</button></div></div>
                  </div>}
                </div>
                {receiptSubmitted ? <p className="mt-4 rounded-xl border border-emerald-800/50 bg-emerald-950/30 p-4 text-sm leading-7 text-emerald-300">رسید ثبت شده و در انتظار بررسی مدیر است. تا اعلام نتیجه، از پرداخت مجدد خودداری کنید.</p> : (
                  <form onSubmit={handleReceiptSubmit} className="mt-5 space-y-4">
                    <div><label htmlFor="bank-transfer-receipt" className="mb-2 block text-sm font-semibold">تصویر رسید پرداخت (حداکثر ۵ مگابایت)</label><input id="bank-transfer-receipt" type="file" accept="image/jpeg,image/png,image/webp,image/avif" required onChange={(event) => setReceiptFile(event.target.files?.[0] || null)} className="block w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm file:ml-3 file:rounded-lg file:border-0 file:bg-zinc-700 file:px-3 file:py-2 file:text-white" /></div>
                    <div><label htmlFor="bank-transfer-note" className="mb-2 block text-sm">توضیحات (اختیاری)</label><textarea id="bank-transfer-note" rows={2} maxLength={500} value={receiptNote} onChange={(event) => setReceiptNote(event.target.value)} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm outline-none focus:border-cyan-600" /></div>
                    <button type="submit" disabled={!receiptFile || receiptSubmitting || receiptDeadlineExpired} className="w-full rounded-xl bg-cyan-600 px-5 py-3 font-bold text-white disabled:opacity-50">{receiptSubmitting ? "در حال ثبت رسید..." : receiptDeadlineExpired ? "مهلت ارسال رسید تمام شده" : "ثبت رسید برای بررسی"}</button>
                  </form>
                )}
              </section>
            )}

            {/* اقلام سفارش */}
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-5 sm:p-7">
              <SectionHeading
                icon={<FiPackage size={21} />}
                title="اقلام سفارش"
                description={`${cartItems.length.toLocaleString("fa-IR")} نوع محصول در سبد خرید`}
              />

              <div className="divide-y divide-zinc-800">
                {cartItems.map((item, index) => {
                  const product = item.product ?? item;
                  const title =
                    product.name ??
                    product.title ??
                    product.productName ??
                    "محصول";

                  const price = Number(item.price ?? product.price ?? 0);

                  const quantity = Number(item.quantity ?? 1);

                  const image =
                    item.image ??
                    product.image ??
                    (Array.isArray(product.images)
                      ? product.images[0]
                      : product.images);

                  const productId =
                    item.productCode ??
                    product.productCode ??
                    product.code ??
                    product.id;

                  return (
                    <div
                      key={item.id ?? productId ?? index}
                      className="flex items-center gap-3 py-4 first:pt-0 last:pb-0"
                    >
                      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                        {image ? (
                          <img
                            src={image}
                            alt={title}
                            className="h-full w-full object-contain"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-zinc-600">
                            <FiPackage size={22} />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-semibold leading-6 text-white">
                          {title}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400">
                          تعداد: {quantity.toLocaleString("fa-IR")}
                        </p>
                      </div>

                      <p className="shrink-0 text-sm font-bold text-white">
                        {formatPrice(price * quantity)}
                      </p>
                    </div>
                  );
                })}
              </div>

              <Link
                to="/cart"
                className="mt-5 inline-flex items-center gap-2 text-sm text-zinc-400 transition hover:text-white"
              >
                ویرایش سبد خرید
                <FiChevronLeft />
              </Link>
            </section>
          </div>

          {/* خلاصه پرداخت */}
          <aside className="lg:sticky lg:top-6">
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
              <SectionHeading
                icon={<FiCreditCard size={21} />}
                title="خلاصه سفارش"
              />

              <div className="space-y-4">
                <SummaryRow
                  label="مجموع محصولات"
                  value={formatPrice(productSubtotal)}
                />

                <SummaryRow
                  label="هزینه ارسال"
                  value={
                    shippingLoading
                      ? "در حال محاسبه..."
                      : selectedShippingMethod
                        ? formatPrice(shippingCost)
                        : "انتخاب نشده"
                  }
                />

                <div className="border-t border-zinc-800 pt-4">
                  <SummaryRow
                    label="مبلغ قابل پرداخت"
                    value={formatPrice(finalTotal)}
                    strong
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handlePlaceOrder}
                disabled={!canPlaceOrder}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3.5 font-bold text-zinc-900 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 cursor-pointer"
              >
                {placingOrder ? (
                  paymentMethod === "ZARINPAL" ? "در حال انتقال به درگاه..." : "در حال ایجاد سفارش..."
                ) : (
                  <>
                    ادامه و پرداخت
                    <FiChevronLeft />
                  </>
                )}
              </button>

              {paymentMethod === "ZARINPAL" && !PAYMENT_FLOW_READY && (
                <p className="mt-3 rounded-xl border border-amber-900/50 bg-amber-950/20 p-3 text-xs leading-6 text-amber-200">
                  درگاه پرداخت هنوز برای استفاده واقعی فعال نشده است.
                </p>
              )}

              {hasUnsavedAddressChanges && (
                <p className="mt-3 text-xs leading-6 text-amber-300">
                  ابتدا تغییرات آدرس را ذخیره کنید.
                </p>
              )}

              <p className="mt-4 text-center text-xs leading-6 text-zinc-500">
                اطلاعات سفارش پیش از پرداخت باید توسط سرور اعتبارسنجی شود.
              </p>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}

function Step({ number, title, active = false, completed = false }) {
  return (
    <div
      className={`flex min-w-0 items-center gap-2 rounded-2xl border p-3 sm:gap-3 sm:p-4 ${
        active
          ? "border-cyan-700 bg-cyan-900/40"
          : completed
            ? "border-zinc-700 bg-zinc-900"
            : "border-zinc-800 bg-zinc-900/50"
      }`}
    >
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
          active || completed
            ? "bg-white text-zinc-900"
            : "bg-zinc-800 text-zinc-400"
        }`}
      >
        {completed ? <FiCheckCircle size={17} /> : number}
      </span>
      <span
        className={`truncate text-xs font-semibold sm:text-sm ${
          active || completed ? "text-white" : "text-zinc-500"
        }`}
      >
        {title}
      </span>
    </div>
  );
}

function SectionHeading({ icon, title, description }) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <span className="mt-0.5 shrink-0 text-zinc-300">{icon}</span>
      <div>
        <h2 className="font-bold text-white sm:text-lg">{title}</h2>
        {description && (
          <p className="mt-1 text-xs leading-6 text-zinc-400 sm:text-sm">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  name,
  value,
  onChange,
  placeholder,
  required = false,
  inputMode,
}) {
  return (
    <div>
      <label
        htmlFor={name}
        className="mb-2 block text-sm font-medium text-zinc-300"
      >
        {label}
      </label>
      <input
        id={name}
        name={name}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        inputMode={inputMode}
        autoComplete="off"
        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-cyan-600 focus:ring-2 focus:ring-cyan-900/40"
      />
    </div>
  );
}

function SummaryRow({ label, value, strong = false }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span
        className={`text-sm ${
          strong ? "font-bold text-white" : "text-zinc-400"
        }`}
      >
        {label}
      </span>
      <span
        className={`text-left ${
          strong
            ? "text-base font-extrabold text-white"
            : "text-sm font-medium text-zinc-200"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function LoadingLine({ text }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/40 p-4 text-sm text-zinc-400">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-white" />
      {text}
    </div>
  );
}

function PageMessage({ message }) {
  return (
    <main
      dir="rtl"
      className="flex min-h-[60vh] items-center justify-center bg-cyan-950 px-4 text-white"
    >
      <div className="flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-6 py-5 text-sm text-zinc-300">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-600 border-t-white" />
        {message}
      </div>
    </main>
  );
}
