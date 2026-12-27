const escapeXml = (value) =>
  String(value).replace(/[<>&"']/g, (character) => {
    const entities = {
      "<": "&lt;",
      ">": "&gt;",
      "&": "&amp;",
      '"': "&quot;",
      "'": "&apos;",
    };
    return entities[character];
  });

const formatLastModified = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export const resolveSitemapCacheControl = ({ isStaging = false } = {}) =>
  isStaging
    ? "no-store"
    : "public, max-age=900, stale-while-revalidate=3600";

export const resolveSitemapPolicyHeaders = ({ isStaging = false } = {}) => ({
  "Cache-Control": resolveSitemapCacheControl({ isStaging }),
  "X-Persoona-Sitemap-Policy": isStaging
    ? "staging-no-store-v1"
    : "production-cache-v1",
});

export const resolveSitemapSiteUrl = ({ frontendUrl, isStaging = false } = {}) => {
  const candidate = typeof frontendUrl === "string" ? frontendUrl.trim() : "";

  if (!candidate && isStaging) {
    throw new Error("FRONTEND_URL is required in Staging.");
  }

  const url = new URL(candidate || "https://persoona.ir");
  const isLocalhost =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1";

  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !isLocalhost)
  ) {
    throw new Error("Sitemap site URL must be a clean HTTPS origin.");
  }

  return url.origin;
};

export const buildSitemapXml = ({
  siteUrl,
  products = [],
  categories = [],
}) => {
  const origin = resolveSitemapSiteUrl({ frontendUrl: siteUrl, isStaging: true });
  const entries = [
    { path: "/", lastModified: null },
    { path: "/categories", lastModified: null },
    { path: "/about", lastModified: null },
    { path: "/faq", lastModified: null },
    { path: "/terms", lastModified: null },
    { path: "/privacy", lastModified: null },
    { path: "/discounts", lastModified: null },
    ...categories
      .filter((category) => category?.slug)
      .map((category) => ({
        path: `/category/${encodeURIComponent(category.slug)}`,
        lastModified: formatLastModified(category.updatedAt),
      })),
    ...products
      .filter((product) => product?.productCode != null)
      .map((product) => ({
        path: `/product/${encodeURIComponent(String(product.productCode))}`,
        lastModified: formatLastModified(product.updatedAt),
      })),
  ];

  const uniqueEntries = [
    ...new Map(entries.map((entry) => [entry.path, entry])).values(),
  ].slice(0, 50_000);

  const urls = uniqueEntries
    .map(({ path, lastModified }) => {
      const location = escapeXml(new URL(path, origin).toString());
      const lastmod = lastModified
        ? `\n    <lastmod>${escapeXml(lastModified)}</lastmod>`
        : "";
      return `  <url>\n    <loc>${location}</loc>${lastmod}\n  </url>`;
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    "</urlset>",
    "",
  ].join("\n");
};
