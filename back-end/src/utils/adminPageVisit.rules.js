const STATIC_ADMIN_PAGES = new Set([
  "/admin",
  "/admin/products",
  "/admin/products/create",
  "/admin/discounts",
  "/admin/categories",
  "/admin/orders",
  "/admin/product-comments",
  "/admin/support",
  "/admin/analytics",
  "/admin/users",
  "/admin/administrators",
  "/admin/banners",
  "/admin/footer-trust-badges",
  "/admin/social-links",
  "/admin/payment-settings",
  "/admin/bank-transfers",
  "/admin/faq",
  "/admin/about",
  "/admin/site-settings",
  "/admin/shipping-methods",
]);

export const normalizeAdminPagePath = (value) => {
  if (typeof value !== "string" || value.length > 500) return null;
  const path = value.split(/[?#]/, 1)[0];
  if (!path.startsWith("/admin/") && path !== "/admin") return null;
  if (path.startsWith("//")) return null;

  if (STATIC_ADMIN_PAGES.has(path)) return path;

  // Dynamic route parameters are represented by templates, never stored verbatim.
  if (/^\/admin\/products\/[a-zA-Z0-9_-]{1,80}\/edit$/.test(path)) {
    return "/admin/products/:productCode/edit";
  }
  if (/^\/admin\/categories\/[a-z0-9-]{1,80}$/i.test(path)) {
    return "/admin/categories/:slug";
  }
  return null;
};
