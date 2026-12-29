# Staging SEO origin

The Staging frontend and backend use separate HTTPS hosts. Their public SEO origin
must be the Staging frontend, never the Production apex domain.

## Frontend build

From `front-end/`, copy `.env.staging.example` to `.env.staging` and build with:

```sh
npm run build:staging
```

The Vite configuration fails closed unless these exact values are set:

- `VITE_SITE_ORIGIN=https://staging.persoona.ir`
- `VITE_API_URL=https://staging-api.persoona.ir/api`

This prevents a Staging build from silently inheriting Production canonical URLs or
calling the Production API.

## Backend sitemap

The backend derives sitemap links from its validated `FRONTEND_URL`. In Staging,
server startup already requires that value to be the exact Staging frontend origin.
The sitemap route no longer hardcodes the Production hostname.

## Prerender and live SEO checks

Run the prerender tool with both Staging origins explicitly supplied:

```sh
PERSOONA_SITE_ORIGIN=https://staging.persoona.ir \
PERSOONA_LIVE_API_BASE_URL=https://staging-api.persoona.ir/api \
node seo-tests/prerender-sitemap.cjs
```

For live SEO verification, the same values can be supplied as environment variables.
The tools reject mixed-origin sitemap entries rather than silently dropping them.

These changes prepare the application build and checks; they do not deploy to Staging
or change any live server configuration.


## Sitemap cache policy

The API sends `Cache-Control: no-store` in Staging so a previously cached
Production-origin sitemap cannot persist after a Staging correction. Production
retains its existing `public, max-age=900, stale-while-revalidate=3600` policy.
The Staging preflight explicitly checks the `no-store` response directive as
well as the product/category URL origins.

The Sitemap response also exposes the non-sensitive
`X-Persoona-Sitemap-Policy: staging-no-store-v1` marker in Staging. The preflight
requires both this marker and `Cache-Control: no-store`, providing an explicit
runtime signal that the Candidate's Staging Sitemap policy is active. Production
uses the separate `production-cache-v1` marker.
