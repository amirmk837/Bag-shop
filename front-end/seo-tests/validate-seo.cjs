const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const SITE_ORIGIN = new URL(
  process.env.PERSOONA_SITE_ORIGIN || process.env.VITE_SITE_ORIGIN || "https://persoona.ir",
).origin;
const PRODUCT_CODE = "ALX812BLY";
const PRODUCT_TITLE = "کوله پشتی لپ تاپ الکسا 16 اینچ </script><script>window.__persoonaSeoXss = true</script>";
const PRODUCT_DESCRIPTION = "محصول آزمایشی برای اعتبارسنجی اطلاعات ساختاریافته سئو.";
const PRODUCT_IMAGE = "https://persoona.ir/uploads/seo-test.webp";

const product = {
  productCode: PRODUCT_CODE,
  title: PRODUCT_TITLE,
  brand: "Alexa",
  price: 2000000,
  discountedPrice: 1800000,
  count: 4,
  description: PRODUCT_DESCRIPTION,
  images: [PRODUCT_IMAGE],
  specifications: [],
};

const categories = [
  {
    id: 1,
    name: "ورزشی",
    slug: "sport",
    image: null,
    parent: null,
    children: [],
  },
];

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const pathname = url.pathname;

      if (pathname === `/api/products/${PRODUCT_CODE}`) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, data: product }),
        });
      }

      if (pathname === "/api/categories") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, data: categories }),
        });
      }

      if (pathname === "/api/products") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            success: true,
            data: [],
            pagination: {
              page: 1,
              limit: 12,
              total: 0,
              totalPages: 0,
              hasMore: false,
            },
          }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: [] }),
      });
    });

    const origin = "http://127.0.0.1:4173";

    await page.goto(`${origin}/product/${PRODUCT_CODE}`, {
      waitUntil: "networkidle",
    });
    await page.waitForFunction(() =>
      document.querySelector(
        'script[type="application/ld+json"][data-persoona-seo="true"]',
      ),
    );

    const productSeo = await page.evaluate(() => ({
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      ogTitle: document.querySelector('meta[property="og:title"]')?.content,
      jsonLd: JSON.parse(
        document.querySelector(
          'script[type="application/ld+json"][data-persoona-seo="true"]',
        ).textContent,
      ),
    }));

    assert.match(productSeo.title, new RegExp(PRODUCT_CODE + "|الکسا"));
    assert.ok(productSeo.description?.includes("آزمایشی"));
    assert.equal(
      productSeo.canonical,
      `${SITE_ORIGIN}/product/${PRODUCT_CODE}`,
    );
    assert.ok(productSeo.ogTitle?.includes("الکسا"));
    assert.equal(productSeo.jsonLd["@type"], "Product");
    assert.equal(productSeo.jsonLd.sku, PRODUCT_CODE);
    assert.equal(productSeo.jsonLd.offers.priceCurrency, "IRR");
    assert.equal(productSeo.jsonLd.offers.price, "18000000");
    assert.equal(
      productSeo.jsonLd.offers.availability,
      "https://schema.org/InStock",
    );
    assert.deepEqual(productSeo.jsonLd.image, [PRODUCT_IMAGE]);

    const serializedProductHtml = await page.content();
    assert.ok(
      serializedProductHtml.includes("\\u003c/script\\u003e"),
      "JSON-LD must escape script-closing sequences before HTML serialization",
    );
    assert.ok(
      !serializedProductHtml.includes("</script><script>window.__persoonaSeoXss"),
      "Untrusted product text must not create an executable script boundary",
    );

    console.log("PASS product metadata and Product JSON-LD");

    await page.goto(`${origin}/category/sport`, {
      waitUntil: "networkidle",
    });
    await page.waitForFunction(() =>
      document.querySelector(
        'script[type="application/ld+json"][data-persoona-seo="true"]',
      ),
    );

    const categorySeo = await page.evaluate(() => ({
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.content,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      jsonLd: JSON.parse(
        document.querySelector(
          'script[type="application/ld+json"][data-persoona-seo="true"]',
        ).textContent,
      ),
    }));

    assert.ok(categorySeo.title.includes("ورزشی"));
    assert.ok(categorySeo.description.includes("ورزشی"));
    assert.equal(
      categorySeo.canonical,
      `${SITE_ORIGIN}/category/sport`,
    );
    assert.equal(categorySeo.jsonLd["@type"], "CollectionPage");
    assert.equal(categorySeo.jsonLd.name, "ورزشی");
    assert.equal(
      categorySeo.jsonLd.breadcrumb["@type"],
      "BreadcrumbList",
    );
    assert.equal(
      categorySeo.jsonLd.breadcrumb.itemListElement.length,
      2,
    );

    console.log("PASS category metadata, CollectionPage and BreadcrumbList");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
