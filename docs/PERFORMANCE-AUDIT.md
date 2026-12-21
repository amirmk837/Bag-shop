# Performance audit procedure

## Current baseline

The latest successful production-branch build report records:

- Main JavaScript: 285.61 kB (88.52 kB gzip)
- Main CSS: 240.95 kB (30.30 kB gzip)
- Account route chunk: 132.31 kB (37.95 kB gzip)
- Bank-transfer admin route chunk: 11.47 kB (3.27 kB gzip)

These are compiled asset sizes only. They are not Lighthouse scores or Core Web Vitals.

A low-risk font-loading improvement is included in this branch: the Vazirmatn stylesheet is now discovered from the document head, with a jsDelivr preconnect, rather than being fetched through a nested CSS `@import`.

## Lighthouse baseline

Run the audit against the currently deployed site before deploying this branch. This gives a comparable pre-release baseline without changing production.

Install/run Lighthouse:

```bash
npx lighthouse https://persoona.ir --form-factor=mobile --throttling-method=simulate --only-categories=performance --chrome-flags="--headless --no-sandbox" --output=html --output-path=./lighthouse-mobile.html
npx lighthouse https://persoona.ir --form-factor=mobile --throttling-method=simulate --only-categories=performance --chrome-flags="--headless --no-sandbox" --output=json --output-path=./lighthouse-mobile.json
npx lighthouse https://persoona.ir --preset=desktop --only-categories=performance --chrome-flags="--headless --no-sandbox" --output=html --output-path=./lighthouse-desktop.html
npx lighthouse https://persoona.ir --preset=desktop --only-categories=performance --chrome-flags="--headless --no-sandbox" --output=json --output-path=./lighthouse-desktop.json
```

Run each profile three times under comparable conditions and compare the median, not a single run.

Record:
- Performance score
- LCP, INP, CLS
- FCP, Speed Index, TBT
- TTFB and document response size
- Largest image and JavaScript transfer sizes

## Optimization gate

Do not make broad image, caching, or code-splitting changes until the report identifies the dominant bottleneck. After a change, repeat the same mobile and desktop runs and compare medians. Keep the report files with the release notes.

## Current status

F36 remains in progress. A Lighthouse run against the live site was not executed during this implementation pass; the current CI workflow validates build and tests only. No production deployment or configuration change was made.
