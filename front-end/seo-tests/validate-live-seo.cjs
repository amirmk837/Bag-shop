const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const SITE_ORIGIN = new URL(
  process.env.PERSOONA_SITE_ORIGIN || "https://staging.persoona.ir",
).origin;
const API_BASE = new URL(
  process.env.PERSOONA_LIVE_API_BASE_URL || "https://staging-api.persoona.ir/api",
  SITE_ORIGIN,
).href.replace(/\/+$/, "");
const PRODUCT_CODE = process.env.PERSOONA_SEO_PRODUCT_CODE || "ALX812BLY";
const CATEGORY_SLUG = process.env.PERSOONA_SEO_CATEGORY_SLUG || "sport";

let liveProduct = null;
let liveCategory = null;

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.route("**/api/**", async (route) => {
      if (route.request().method() !== "GET") {
        return route.continue();
      }

      const requestUrl = new URL(route.request().url());
      const apiPath = requestUrl.pathname.replace(/^\/api/, "");
      const remoteUrl = `${API_BASE}${apiPath}${requestUrl.search}`;
      const response = await fetch(remoteUrl, {
        headers: { Accept: "application/json" },
      });
      const body = await response.text();
      const isProductRequest = apiPath === `/products/${PRODUCT_CODE}`;
      const isCategoryRequest = apiPath === "/categories";

      if (!response.ok && (isProductRequest || isCategoryRequest)) {
        throw new Error(`Live API returned ${response.status}: ${remoteUrl} — ${body.slice(0, 250)}`);
      }

      if (isProductRequest || isCategoryRequest) {
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          throw new Error(`Live API returned non-JSON data: ${remoteUrl}`);
        }

        if (isProductRequest) {
          liveProduct = parsed?.data ?? parsed;
        }
        if (isCategoryRequest) {
          const categories = parsed?.data ?? parsed;
          liveCategory = Array.isArray(categories)
            ? categories.find((item) => item?.slug === CATEGORY_SLUG)
            : null;
        }
      }

      return route.fulfill({
        status: response.status,
        contentType: response.headers.get("content-type") || "application/json",
        body,
      });
    });

    const origin = "http://127.0.0.1:4173";
    // Wait for DOM readiness, then the explicit JSON-LD assertion below; networkidle is unstable with ongoing storefront requests.
    await page.goto(`${origin}/product/${PRODUCT_CODE}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      document.querySelector('script[type="application/ld+json"][data-persoona-seo="true"]'),
    );

    assert.ok(liveProduct?.productCode, `Product ${PRODUCT_CODE} was not returned by the live API`);
    const productSeo = await page.evaluate(() => ({
      title: document.title,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      jsonLd: JSON.parse(document.querySelector('script[type="application/ld+json"][data-persoona-seo="true"]').textContent),
    }));

    assert.ok(productSeo.title.includes(liveProduct.title || PRODUCT_CODE), "Product title was not reflected in document title");
    assert.equal(productSeo.canonical, `${SITE_ORIGIN}/product/${encodeURIComponent(PRODUCT_CODE)}`);
    assert.equal(productSeo.jsonLd["@type"], "Product");
    assert.equal(productSeo.jsonLd.sku, liveProduct.productCode);

    const expectedPrice = Number(
      Number.isSafeInteger(Number(liveProduct.discountedPrice)) &&
      Number(liveProduct.discountedPrice) > 0 &&
      Number(liveProduct.discountedPrice) < Number(liveProduct.price)
        ? liveProduct.discountedPrice
        : liveProduct.price,
    );
    if (Number.isSafeInteger(expectedPrice) && expectedPrice > 0) {
      assert.equal(productSeo.jsonLd.offers?.priceCurrency, "IRR");
      assert.equal(productSeo.jsonLd.offers?.price, String(Math.round(expectedPrice * 10)));
    } else {
      assert.equal(productSeo.jsonLd.offers, undefined, "Invalid price must not produce an Offer");
    }
    console.log(`PASS live product SEO: ${liveProduct.productCode} — ${liveProduct.title}`);

    await page.goto(`${origin}/category/${CATEGORY_SLUG}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      document.querySelector('script[type="application/ld+json"][data-persoona-seo="true"]'),
    );

    assert.ok(liveCategory?.name, `Category ${CATEGORY_SLUG} was not returned by the live API`);
    const categorySeo = await page.evaluate(() => ({
      title: document.title,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      jsonLd: JSON.parse(document.querySelector('script[type="application/ld+json"][data-persoona-seo="true"]').textContent),
    }));

    assert.ok(categorySeo.title.includes(liveCategory.name), "Live category name was not reflected in document title");
    assert.equal(categorySeo.canonical, `${SITE_ORIGIN}/category/${encodeURIComponent(CATEGORY_SLUG)}`);
    assert.equal(categorySeo.jsonLd["@type"], "CollectionPage");
    assert.equal(categorySeo.jsonLd.name, liveCategory.name);
    assert.equal(categorySeo.jsonLd.breadcrumb["@type"], "BreadcrumbList");
    assert.equal(
      categorySeo.jsonLd.breadcrumb.itemListElement.length,
      liveCategory.parent ? 3 : 2,
    );
    console.log(`PASS live category SEO: ${CATEGORY_SLUG} — ${liveCategory.name}`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
