import {
  useCallback,
  useEffect,
  useState,
} from "react";
const loadCartApi = () => import("../services/cartApi");
import { useAuth } from "./useAuth";
import { CartContext } from "./cartContextValue";

const emptyCart = {
  id: null,
  items: [],
  totalItems: 0,
  subtotal: 0,
};

export const CartProvider = ({ children }) => {
  const { isAuthenticated } = useAuth();

  const [cart, setCart] = useState(emptyCart);
  const [loading, setLoading] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [lastAddAnimation, setLastAddAnimation] = useState(null);
  const [previousAuthentication, setPreviousAuthentication] = useState(isAuthenticated);

  if (previousAuthentication !== isAuthenticated) {
    setPreviousAuthentication(isAuthenticated);
    if (!isAuthenticated) {
      setCart(emptyCart);
      setLoading(false);
      setInitialized(false);
      setLoadError("");
    }
  }

  useEffect(() => {
    if (!isAuthenticated) return;
    refreshCart().catch(() => {});
  }, [isAuthenticated, refreshCart]);

  // سبد خرید پس از احراز هویت بارگذاری می‌شود تا شمارنده هدر مقدار واقعی داشته باشد.
  const refreshCart = useCallback(async () => {
    if (!isAuthenticated) {
      setCart(emptyCart);
      setInitialized(true);
      setLoadError("");
      return emptyCart;
    }

    try {
      setLoading(true);
      const { getCart } = await loadCartApi();
      const data = await getCart();
      setCart(data);
      setLoadError("");
      return data;
    } catch (error) {
      console.error("Refresh cart error:", error);
      setLoadError(error?.message || "دریافت سبد خرید ناموفق بود.");
      throw error;
    } finally {
      setLoading(false);
      setInitialized(true);
    }
  }, [isAuthenticated]);

  const addToCart = async (productCode, quantity = 1, color = "") => {
    const { addToCart } = await loadCartApi();
    const data = await addToCart(productCode, quantity, color);
    setCart(data);
    setLastAddAnimation((previous) => ({ id: (previous?.id || 0) + 1, quantity: Math.max(1, Number(quantity) || 1) }));
    setInitialized(true);
    setLoadError("");
    return data;
  };

  const updateCartItem = async (productCode, quantity, color = "") => {
    const { updateCartItem } = await loadCartApi();
    const data = await updateCartItem(productCode, quantity, color);
    setCart(data);
    setInitialized(true);
    setLoadError("");
    return data;
  };

  const removeCartItem = async (productCode, color = "") => {
    const { removeCartItem } = await loadCartApi();
    const data = await removeCartItem(productCode, color);
    setCart(data);
    setInitialized(true);
    setLoadError("");
    return data;
  };

  const clearCart = async () => {
    const { clearCart } = await loadCartApi();
    const data = await clearCart();
    setCart(data);
    setInitialized(true);
    setLoadError("");
    return data;
  };

  const visibleCart = cart;
  const value = {
    cart: visibleCart,
    items: Array.isArray(visibleCart.items) ? visibleCart.items : [],
    loading,
    initialized,
    loadError,
    lastAddAnimation,
    addToCart,
    updateCartItem,
    removeCartItem,
    clearCart,
    refreshCart,
    totalItems: Number(visibleCart.totalItems || 0),
    subtotal: Number(visibleCart.subtotal || 0),
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};

