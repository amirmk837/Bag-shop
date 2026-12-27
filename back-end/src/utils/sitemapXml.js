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

export const buildSitemapXml = ({
  siteUrl,
  products = [],
  categories = [],
}) => {
  const origin = new URL(siteUrl).origin;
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
