# CodeQL security triage

**Current candidate branch:** `feature/persoona-completion-pass`  
**Latest CodeQL-analyzed commit:** `baa5b39465bb9b3c3305aab1164b0147f75bb9fc`  
**Latest CodeQL result:** **0 findings**. The SARIF artifact for PR run [52144984111](https://github.com/amirmk837/Bag-shop/actions/runs/52144984111), artifact `17990011234`, contains zero results. Push run [52144974807](https://github.com/amirmk837/Bag-shop/actions/runs/52144974807), artifact `17989354275`, was also downloaded and inspected; `javascript.sarif` contains zero results.

## Latest validation — 27 December 2026

- Project checks PR run [52144984276](https://github.com/amirmk837/Bag-shop/actions/runs/52144984276): PASS. This includes shell syntax checks and fixture tests for both the Nginx cache/header filter and the upload/frontend-dist metadata inventory.
- Project checks Push run [52144974876](https://github.com/amirmk837/Bag-shop/actions/runs/52144974876): PASS.
- Admin notification Outbox PR run [52144984104](https://github.com/amirmk837/Bag-shop/actions/runs/52144984104): PASS.
- SEO browser validation PR run [52144984143](https://github.com/amirmk837/Bag-shop/actions/runs/52144984143): PASS.
- CodeQL security analysis PR run [52144984111](https://github.com/amirmk837/Bag-shop/actions/runs/52144984111): PASS; SARIF artifact contains **0 results**.
- CodeQL security analysis Push run [52144974807](https://github.com/amirmk837/Bag-shop/actions/runs/52144974807): PASS; SARIF artifact contains **0 results**.
- Live Staging preflight [52144974848](https://github.com/amirmk837/Bag-shop/actions/runs/52144974848): **BLOCKED** at the Sitemap cache-policy check. The response is HTTP 200 from nginx but still returns `Cache-Control: public, max-age=900, stale-while-revalidate=3600`; `no-store` is absent, so the policy-marker and canonical checks do not run.

## Historical PR annotations



The six historical CodeQL inline review threads on PR #51 were checked individually: all are marked **resolved** and **outdated**. They comprise the missing-rate-limiting annotation on the bank-transfer upload integration path and five user-controlled-bypass annotations in the authentication controller. They are not active unresolved review threads on the current diff. The latest zero-result SARIF independently confirms that the analyzed commit has no CodeQL results; no alert dismissal or query suppression was used to obtain that result.

This document records the code paths and compensating controls observed during review. It does not suppress CodeQL alerts or claim that all findings are exploitable or harmless.

## File-system path handling

The prior `js/path-injection` findings are no longer present in the reviewed SARIF. Public upload reads, image conversion targets and cleanup now use `src/utils/uploadPathSafety.js`.

The helper:
- permits only the fixed product, banner, site and footer-trust upload directories;
- validates that Multer's `destination`, server-generated `filename` and `path` resolve to the same file;
- rejects path separators, traversal segments and unexpected filename characters;
- checks regular-file and canonical real-path containment before reading image content;
- permits only the two known generated conversion suffixes (`.webp` and `.optimized.webp`);
- constrains stored footer-trust image deletion to one filename below the fixed directory.

Tests in `tests/uploadPathSafety.test.js` cover path traversal, mismatched paths, unknown directories and generated output paths. The upload validation tests use Multer-shaped file metadata and exercise product and banner upload roots.

Private bank-transfer receipts are intentionally uploaded from an in-memory request buffer. MIME/signature, byte count and maximum size are checked first; the filename is generated with `crypto.randomUUID()`; the directory is canonicalized; the file is opened with exclusive creation and restrictive permissions; and a partially written file is removed on failure.

## `js/user-controlled-bypass` — no results on candidate `352d8d4`

The previous SARIF on `ff5e44a` contained six findings from this rule: five on Login/Register controller validation branches and one on the missing-cookie guard. The follow-up refactor removed those user-controlled branch gates without removing input validation or weakening authentication:

- `controllers/auth.controller.js` normalizes a non-object request body to an empty object, then always calls `loginUser` or `registerUser`. It no longer uses request-field conditions to decide whether the authentication/registration service is invoked.
- `services/auth.service.js` remains the single validation boundary. `loginUser` checks that identifier and password are strings and non-empty before querying PostgreSQL; it loads the account, rejects inactive/deleted users and compares the submitted password with the stored bcrypt hash. `registerUser` validates username type/length, phone format and password policy before database writes, and fixes the new account role to `USER` with no admin permissions. Invalid registration input returns HTTP 400.
- `middlewares/auth.middleware.js` always calls `verifyToken(token ?? "")`. An absent, duplicate or malformed cookie therefore reaches the JWT verifier as an empty token and is rejected through the existing JWT-error handler with HTTP 401. Only a verified token proceeds to canonical subject/tokenVersion checks and database identity loading.

The six prior findings are absent from the SARIF for exact candidate `352d8d4`. No alert was dismissed or suppressed; this is a code-flow refactor and re-analysis result. The CodeQL result count is zero for this SARIF.

### Negative-test coverage

- `tests/authSecurity.integration.js` exercises the real registration and login controllers against the disposable PostgreSQL CI database. It submits forged `role`, `permissions`, `isActive` and `tokenVersion` fields and asserts that the stored account remains `USER` with no admin permissions; a wrong password returns 401 without issuing a cookie.
- The same integration test signs a valid JWT whose role claim says `ADMIN` for that customer account. `requireAuth` must reload the account from PostgreSQL, restore the actual `USER` role, and the privileged permission middleware must return 403.
- The test also rejects null/array bodies, non-string credentials, invalid username/phone/password values, a missing cookie, duplicate authentication cookies, malformed percent-encoding, a tampered signature, revoked tokenVersion and an inactive account.
- It signs otherwise-valid JWTs with coercible but non-canonical subjects (`1e0`, hexadecimal, whitespace and leading-zero forms) and a string `tokenVersion`; all must return 401 before a protected route is reached.
- `tests/jwtTokens.test.js` rejects JWTs with an untrusted issuer, audience or signing algorithm, in addition to signature tampering and weak secrets.
- `tests/paymentLifecycle.integration.js` verifies that browser-supplied `Status` cannot suppress Verify or override a rejected Verify response. These are CI tests with an injected verifier; they are not a real Zarinpal Sandbox transaction.

Project checks passed on candidate `352d8d4`, including Backend unit tests, PostgreSQL integration/concurrency tests, frontend lint/build, browser smoke and Staging host-isolation policy. The separate Outbox workflow and CodeQL workflow also passed. The CodeQL SARIF artifact for this exact SHA contains zero results. No Production deployment, database migration or live payment test is included in this work.

## `js/missing-rate-limiting` — resolved in reviewed SARIF

The CodeQL SARIF for current candidate `352d8d4` contains **zero results**, including zero `js/missing-rate-limiting`. The previous 67 rate-limiting findings were produced because the global API budget was implemented only with the project's custom middleware, which the CodeQL query did not model.

The global guards now use `express-rate-limit@8.7.6`, a middleware modeled by CodeQL:
- `/api`: 1,200 requests per IP per 15 minutes.
- `/api/admin`: an additional 600 requests per IP per 15 minutes.
- Standard headers use `draft-6`; legacy headers are disabled.
- The limiter is mounted before the application API routers, so the budget covers the whole API mount.

Narrower endpoint budgets remain in place on high-impact routes. The custom middleware still supplies per-account/per-admin identity limits that the generic global IP budget cannot express. These include customer session/address/cart/order/support/feedback routes, admin order/customer/support/feedback/payment-settings routes, bank-transfer status/receipt, product/banner/category uploads and settings mutations. The private merchant reveal is limited to five requests per admin per ten minutes; public site-settings and favicon reads share a 600-per-IP/15-minute budget.

Regression coverage:
- `tests/expressRateLimit.integration.test.js` starts a real Express server and verifies that the shared `/api` mount returns 429 on a request to a second API route after the first route consumes the limit; it verifies `Retry-After`.
- `tests/rateLimit.middleware.test.js` verifies separate per-admin budgets for payment-settings reads/updates and merchant-secret reveal.
- `tests/bankTransferUpload.integration.js` applies a limiter to the test-only private receipt upload handler as well as validating the private-file handling.
- Project checks and the separate Outbox workflow run the unit and PostgreSQL integration/concurrency suites.

**Operational limitation:** both `express-rate-limit`'s default memory store and the project's identity-aware custom limiter are process-local. The current backend starts one Node.js listener and the known systemd deployment is a single API service; this matches the current topology but the counters reset on restart. Any future multi-replica deployment needs a shared store (for example Redis) and explicit trusted-proxy/IP configuration. Do not describe the current limits as cluster-wide.

The SARIF for candidate `352d8d4` has no `js/missing-rate-limiting` findings and no other results. The six prior `js/user-controlled-bypass` findings are absent after the documented auth control-flow refactor; no alert dismissal or suppression was used.

## `js/file-system-race` — resolved in reviewed SARIF

The earlier test-only finding in `tests/bankTransferUpload.integration.js` identified a separate `stat(path)` followed by `readFile(path)` sequence. The integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported) and obtains metadata and content from that same file handle. The finding is absent from the zero-result SARIF for commit `352d8d4`.

## Validation

All three required workflows succeeded on exact code-bearing candidate `352d8d48e7e2dbfb89894e603ed87cff1bfd1c66`:
- Project checks: run `52114336030` — Backend, PostgreSQL integration/concurrency, frontend lint/build, browser smoke and Staging host-isolation policy all succeeded.
- Admin notification outbox checks: run `52114336031` — backend-outbox and frontend-checks succeeded.
- CodeQL security analysis: run `52114336044` — analysis and SARIF upload succeeded; the SARIF artifact contains **zero results**.

The auth integration tests cover invalid request shapes, service-layer input validation, missing/duplicate/malformed/tampered cookies, canonical JWT claim formats, forged role claims, revoked sessions and inactive users. No Production deployment, database migration or live payment test is included in this work.

## Follow-up route-level controls (candidate `2a8917a`)

The following additional per-admin-identity limits are applied after authentication and permission checks:

| Route group | Budget per 15 minutes |
| --- | ---: |
| Product create/update/delete | 60 |
| Product image upload | 20 |
| Banner management | 60 |
| Banner image upload | 12 |
| Category create/update/delete | 60 |
| Social link management | 30 |
| Bank-transfer administration | 120 |
| Bank-transfer review decision | 30 |
| Shipping method administration | 40 |
| Admin analytics and dashboard | 120 |
| Admin notifications | 300 |
| Admin page visits and activity | 240 |
| Staff management (all) / mutations | 20 / 10 |
| Admin order reads / mutations | 180 / 60 |
| Admin customer reads / mutations | 120 / 30 |
| Customer bank-transfer status / receipt reads | 60 / 30 |

These route budgets are keyed by the authenticated admin user ID, with a client-IP fallback if the authenticated identity is unexpectedly unavailable. They complement (rather than replace) the global 1,200/15-minute API budget and 600/15-minute `/api/admin` budget. Existing stricter limits for payment settings, footer trust badges, site settings, login, registration, payments, bank-transfer submission and support messages remain in place.

## Additional authenticated-route budgets (through candidate `26e96c0`)

The `fe38582` hardening pass extends per-user/per-admin budgets to the remaining high-impact authenticated routes. Limits are applied only after authentication and the relevant permission checks:
- analytics and dashboard reads: 120/15m per admin;
- notifications: 300/15m per admin to permit routine polling;
- page-visit/activity endpoints: 240/15m per admin;
- staff management: 20/15m total, with an additional 10/15m mutation budget;
- order reads: 180/15m; order, payment-reconciliation and inventory mutations: 60/15m;
- customer administration reads: 120/15m; updates/deletions: 30/15m;
- customer bank-transfer status reads: 60/15m; private receipt reads: 30/15m per authenticated customer.

Candidate `26e96c0` adds account-scoped write limits for customer feedback and support mutations, in addition to the prior IP-scoped message budget. The route-level guards are intentionally layered: IP budgets limit anonymous/account-creation abuse while account budgets stop one signed-in account from exhausting or bypassing another account's allowance. The code-bearing implementation at `ff5e44a` includes the global `express-rate-limit` middleware, per-admin payment-settings controls, callback Status-independent Verify and canonical JWT subject/tokenVersion validation. The SARIF was freshly generated on the exact code-bearing SHA `ff5e44a`.

The global `express-rate-limit` store and the per-account custom limiter are process-local. `server.js` starts one Node.js listener and the known systemd deployment is one API service; this matches the current topology but counters reset on restart. A future multi-replica deployment requires a shared store such as Redis. The prior six `js/user-controlled-bypass` findings are absent from the latest candidate SARIF after the authentication control-flow refactor; no dismissals or suppressions were applied.

## File-system race follow-up

The receipt integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported), then obtains metadata and content from the same file handle. This removes the prior separate `stat(path)` then `readFile(path)` sequence that triggered `js/file-system-race` in the test fixture.
