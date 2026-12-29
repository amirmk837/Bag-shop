import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSitemapXml,
  resolveSitemapCacheControl,
  resolveSitemapPolicyHeaders,
  resolveSitemapSiteUrl,
} from "../src/utils/sitemapXml.js";

test("builds a sitemap containing public pages, categories, and products", () => {
  const xml = buildSitemapXml({
    siteUrl: "https://persoona.ir",
    categories: [{ slug: "school-bags", updatedAt: new Date("2026-12-20T10:00:00Z") }],
    products: [{ productCode: "BAG-123", updatedAt: new Date("2026-12-21T10:00:00Z") }],
  });

  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /https:\/\/persoona\.ir\//);
  assert.match(xml, /https:\/\/persoona\.ir\/privacy/);
  assert.match(xml, /https:\/\/persoona\.ir\/category\/school-bags/);
  assert.match(xml, /https:\/\/persoona\.ir\/product\/BAG-123/);
  assert.match(xml, /<lastmod>2026-12-20T10:00:00\.000Z<\/lastmod>/);
  assert.doesNotMatch(xml, /\/admin|\/checkout|\/account/);
});

test("URL-encodes reserved characters in catalog identifiers", () => {
  const xml = buildSitemapXml({
    siteUrl: "https://persoona.ir",
    categories: [{ slug: "bags&packs" }],
    products: [{ productCode: 'A&B "Special"' }],
  });

  assert.match(xml, /category\/bags%26packs/);
  assert.match(xml, /product\/A%26B%20%22Special%22/);
  assert.doesNotMatch(xml, /<loc>[^<]*A&B/);
});

test("removes duplicate URLs and ignores invalid catalog entries", () => {
  const xml = buildSitemapXml({
    siteUrl: "https://persoona.ir",
    categories: [{ slug: "school" }, { slug: "school" }, {}],
    products: [{ productCode: null }, { productCode: "X-1" }],
  });

  assert.equal((xml.match(/<loc>https:\/\/persoona\.ir\/category\/school<\/loc>/g) || []).length, 1);
  assert.equal((xml.match(/<loc>https:\/\/persoona\.ir\/product\/X-1<\/loc>/g) || []).length, 1);
});


test("uses the configured Staging frontend origin for sitemap URLs", () => {
  const siteUrl = resolveSitemapSiteUrl({
    frontendUrl: "https://staging.persoona.ir",
    isStaging: true,
  });
  const xml = buildSitemapXml({
    siteUrl,
    categories: [{ slug: "school-bags" }],
    products: [{ productCode: "BAG-123" }],
  });

  assert.match(xml, /https:\/\/staging\.persoona\.ir\//);
  assert.match(xml, /https:\/\/staging\.persoona\.ir\/category\/school-bags/);
  assert.match(xml, /https:\/\/staging\.persoona\.ir\/product\/BAG-123/);
  assert.doesNotMatch(xml, /https:\/\/persoona\.ir\//);
});

test("requires an explicit frontend origin in Staging and rejects non-origin URLs", () => {
  assert.throws(
    () => resolveSitemapSiteUrl({ frontendUrl: "", isStaging: true }),
    /FRONTEND_URL is required in Staging/,
  );
  assert.throws(
    () => resolveSitemapSiteUrl({
      frontendUrl: "https://staging.persoona.ir/subpath",
      isStaging: true,
    }),
    /clean HTTPS origin/,
  );
  assert.throws(
    () => resolveSitemapSiteUrl({
      frontendUrl: "http://example.com",
      isStaging: true,
    }),
    /clean HTTPS origin/,
  );
});

test("disables Sitemap caching in Staging while retaining the Production cache policy", () => {
  assert.equal(resolveSitemapCacheControl({ isStaging: true }), "no-store");
  assert.equal(
    resolveSitemapCacheControl({ isStaging: false }),
    "public, max-age=900, stale-while-revalidate=3600",
  );
});

test("exposes a non-sensitive runtime policy marker for the active Sitemap mode", () => {
  assert.deepEqual(resolveSitemapPolicyHeaders({ isStaging: true }), {
    "Cache-Control": "no-store",
    "X-Persoona-Sitemap-Policy": "staging-no-store-v1",
  });
  assert.deepEqual(resolveSitemapPolicyHeaders({ isStaging: false }), {
    "Cache-Control": "public, max-age=900, stale-while-revalidate=3600",
    "X-Persoona-Sitemap-Policy": "production-cache-v1",
  });
});
