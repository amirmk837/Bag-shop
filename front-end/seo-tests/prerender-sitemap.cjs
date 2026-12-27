const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");

const SITE_ORIGIN = new URL(
  process.env.PERSOONA_SITE_ORIGIN ||
  process.env.VITE_SITE_ORIGIN ||
  "https://persoona.ir",
).origin;
const API_BASE = new URL(
  process.env.PERSOONA_LIVE_API_BASE_URL ||
  process.env.VITE_API_URL ||
  `${SITE_ORIGIN}/api`,
  SITE_ORIGIN,
).href.replace(/\/+$/, "");
const PREVIEW_ORIGIN = process.env.PERSOONA_PREVIEW_ORIGIN || "http://127.0.0.1:4173";
const DIST_DIR = path.resolve(process.env.PERSOONA_DIST_DIR || "dist");
const MAX_PRODUCTS = Number(process.env.PERSOONA_PRERENDER_MAX_PRODUCTS || 5000);
const MAX_CATEGORIES = Number(process.env.PERSOONA_PRERENDER_MAX_CATEGORIES || 500);
const PRERENDER_CONCURRENCY = Math.max(1, Math.min(8, Number.parseInt(process.env.PERSOONA_PRERENDER_CONCURRENCY || "4", 10) || 4));

function safeSegment(value) {
  return /^[\p{L}\p{M}\p{N}._~-]+$/u.test(value) && value !== "." && value !== "..";
}

function outputPathFor(url) {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || !["product", "category"].includes(segments[0])) return null;
  const segment = decodeURIComponent(segments[1]);
  if (!safeSegment(segment)) throw new Error("Unsafe route segment in sitemap URL: " + url.href);
  return path.join(DIST_DIR, segments[0], segment, "index.html");
}

async function getSitemapUrls() {
  const response = await fetch(API_BASE + "/seo/sitemap.xml", {
    headers: { Accept: "application/xml,text/xml" },
  });
  if (!response.ok) throw new Error("Sitemap request failed (" + response.status + ")");
  const xml = await response.text();
  const urls = [...xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)]
    .map((match) => new URL(match[1].trim()));
  const foreignUrl = urls.find((url) => url.origin !== SITE_ORIGIN);

  if (foreignUrl) {
    throw new Error(
      `Sitemap URL origin does not match configured site origin ${SITE_ORIGIN}: ${foreignUrl.href}`,
    );
  }

  return urls;
}

async function main() {
  const sitemapUrls = await getSitemapUrls();
  const productUrls = sitemapUrls.filter((url) => url.pathname.startsWith("/product/"));
  const categoryUrls = sitemapUrls.filter((url) => url.pathname.startsWith("/category/"));

  assert.ok(productUrls.length > 0, "Sitemap contains no product URLs");
  assert.ok(categoryUrls.length > 0, "Sitemap contains no category URLs");
  assert.ok(productUrls.length <= MAX_PRODUCTS,
    "Sitemap has " + productUrls.length + " products; configured limit is " + MAX_PRODUCTS);
  assert.ok(categoryUrls.length <= MAX_CATEGORIES,
    "Sitemap has " + categoryUrls.length + " categories; configured limit is " + MAX_CATEGORIES);

  const browser = await chromium.launch({ headless: true });
  const targets = [...categoryUrls, ...productUrls].map((url) => ({
    url,
    destination: outputPathFor(url),
  })).filter((target) => target.destination);

  let nextIndex = 0;
  let generated = 0;

  const worker = async () => {
    const page = await browser.newPage();

    await page.route("**/api/**", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const requestUrl = new URL(route.request().url());
      const apiPath = requestUrl.pathname.replace(/^\/api/, "");
      const remoteUrl = API_BASE + apiPath + requestUrl.search;
      try {
        const response = await fetch(remoteUrl, {
          headers: { Accept: route.request().headers()["accept"] || "application/json" },
          signal: AbortSignal.timeout(30000),
        });
        return route.fulfill({
          status: response.status,
          contentType: response.headers.get("content-type") || "application/json",
          body: await response.text(),
        });
      } catch (error) {
        console.error("API proxy failed: " + remoteUrl, error);
        return route.abort();
      }
    });

    try {
      while (true) {
        const index = nextIndex++;
        if (index >= targets.length) break;

        const { url, destination } = targets[index];
        const response = await page.goto(PREVIEW_ORIGIN + url.pathname, {
          waitUntil: "domcontentloaded",
          timeout: 45000,
        });
        assert.ok(response && response.ok(), "Preview route failed: " + url.pathname);

        await page.waitForFunction(() => {
          const node = document.querySelector(
            'script[type="application/ld+json"][data-persoona-seo="true"]',
          );
          if (!node) return false;
          try {
            const data = JSON.parse(node.textContent || "null");
            return data && ["Product", "CollectionPage"].includes(data["@type"]);
          } catch {
            return false;
          }
        }, { timeout: 30000 });

        const snapshot = await page.evaluate(() => {
          const canonical = document.querySelector('link[rel="canonical"]')?.href;
          const description = document.querySelector('meta[name="description"]')?.content;
          const jsonLdNode = document.querySelector(
            'script[type="application/ld+json"][data-persoona-seo="true"]',
          );
          const jsonLd = JSON.parse(jsonLdNode.textContent);
          return { title: document.title, canonical, description, jsonLd };
        });

        assert.ok(snapshot.title && snapshot.title !== "Persoona | فروشگاه کیف و کوله‌پشتی",
          "Dynamic title missing for " + url.pathname);
        assert.equal(snapshot.canonical, url.href, "Canonical mismatch for " + url.pathname);
        assert.ok(snapshot.description, "Meta description missing for " + url.pathname);
        if (url.pathname.startsWith("/product/")) {
          assert.equal(snapshot.jsonLd["@type"], "Product");
          assert.ok(snapshot.jsonLd.sku, "Product SKU missing for " + url.pathname);
        } else {
          assert.equal(snapshot.jsonLd["@type"], "CollectionPage");
          assert.ok(snapshot.jsonLd.breadcrumb, "Breadcrumb schema missing for " + url.pathname);
        }

        const html = await page.content();
        assert.match(html, /data-persoona-seo="true"/, "SEO metadata not serialized for " + url.pathname);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        const temporaryPath = destination + ".tmp";
        await fs.writeFile(temporaryPath, html, "utf8");
        await fs.rename(temporaryPath, destination);

        const servedResponse = await fetch(PREVIEW_ORIGIN + url.pathname + "/");
        assert.ok(servedResponse.ok, "Static prerender file was not served for " + url.pathname);
        const servedHtml = await servedResponse.text();
        assert.match(servedHtml, /data-persoona-seo="true"/,
          "Served HTML is missing SEO metadata for " + url.pathname);
        assert.ok(servedHtml.includes(snapshot.canonical),
          "Served HTML is missing canonical URL for " + url.pathname);

        generated += 1;
        console.log("PRERENDERED " + url.pathname + " -> " + path.relative(process.cwd(), destination));
      }
    } finally {
      await page.close();
    }
  };

  try {
    const workers = Array.from(
      { length: Math.min(PRERENDER_CONCURRENCY, targets.length) },
      () => worker(),
    );
    const results = await Promise.allSettled(workers);
    const failedWorker = results.find((result) => result.status === "rejected");
    if (failedWorker) throw failedWorker.reason;

    assert.equal(generated, categoryUrls.length + productUrls.length,
      "Not all sitemap product/category URLs were prerendered");
    console.log("PASS prerender: " + categoryUrls.length + " categories + " + productUrls.length + " products (" + generated + " HTML files; concurrency " + Math.min(PRERENDER_CONCURRENCY, targets.length) + ")");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
