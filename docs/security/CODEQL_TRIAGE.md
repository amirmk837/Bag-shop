# CodeQL security triage

**Reviewed candidate:** `feature/persoona-completion-pass`  
**Reviewed SARIF:** commit `ff5e44a97962b10eb69db83612c74fdaa7a56e2f`  
**Result count:** 6 findings, all `js/user-controlled-bypass`. `js/missing-rate-limiting`, `js/path-injection`, `js/http-to-file-access` and `js/file-system-race` are absent from this SARIF.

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

## `js/user-controlled-bypass` (6 findings)

These findings point to conditions involving request values, but the reviewed request values do not directly establish a privileged identity or a paid order:

- `controllers/auth.controller.js`: five findings are attached to the request-driven Login/Register validation branches. Both controllers now reject non-object bodies and non-string/blank credential fields before calling the service. Login still goes through `loginUser`, which loads the account from PostgreSQL, checks active/deleted state and compares the password with bcrypt before a token can be issued. Registration service validation errors now carry HTTP 400; the create operation explicitly fixes role to `USER`, permissions to `[]`, and active/deleted state server-side. The JWT/token is not created from client-supplied privilege fields.
- `middlewares/auth.middleware.js`: the remaining finding is attached to the missing-cookie guard. The cookie is uniquely parsed and the JWT signature is verified by `verifyToken`; subject must be a canonical positive decimal string, tokenVersion must be a non-negative safe integer, and both are checked against the database. Inactive/deleted accounts are rejected. Privileges are derived from the database-loaded user, not request-supplied JWT role/permission claims.
- The previous callback finding is no longer present. The callback controller no longer reads or forwards the browser's `Status` query, and `handleZarinpalCallback` no longer accepts or branches on that value. A callback authority is always checked by server-side Verify.

The six remaining alerts are still visible and are not suppressed. The authentication paths have negative-test coverage, but they remain subject to manual review; do not treat the SARIF count alone as proof that every flow is harmless.

### Negative-test coverage for the reviewed flows

- `tests/authSecurity.integration.js` exercises the real registration and login controllers against the disposable PostgreSQL CI database. It submits forged `role`, `permissions`, `isActive` and `tokenVersion` fields and asserts that the stored account remains `USER` with no admin permissions; a wrong password returns 401 without issuing a cookie.
- The same integration test signs a valid JWT whose role claim says `ADMIN` for that customer account. `requireAuth` must reload the account from PostgreSQL, restore the actual `USER` role, and the privileged permission middleware must return 403.
- The integration test also rejects non-object request bodies, non-string credentials, invalid registration username/phone/password values, duplicate authentication cookies, malformed percent-encoding, a tampered signature, a revoked token version and an inactive account. It signs otherwise-valid JWTs with coercible but non-canonical subjects (`1e0`, hexadecimal, whitespace and leading-zero forms) and a string `tokenVersion`; all must return 401 before a protected route is reached.
- `tests/jwtTokens.test.js` now explicitly rejects JWTs with an untrusted issuer, audience or signing algorithm, in addition to signature tampering and weak secrets.
- `tests/paymentLifecycle.integration.js` verifies that even when the browser supplies `Status=NOK`, the server still invokes Verify. A provider-confirmed response with a valid reference pays the order; a negative Verify response without a reference and an ambiguous timeout both leave payment/order pending.

The tests passed on code-bearing candidate `ff5e44a` (PostgreSQL auth-security integration, malformed request payload regressions and strict JWT claim regressions: `ok`; JWT issuer/audience/algorithm: `ok`; authenticated-account limiter isolation: `ok`; global Express limiter integration: `ok`; callback Status bypass regression: `ok`). The SARIF on this candidate contains 6 findings, all `js/user-controlled-bypass`; no `js/missing-rate-limiting`, `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule IDs are present. These tests strengthen the evidence for the current triage; they do not suppress the six remaining alerts.

## `js/missing-rate-limiting` — resolved in reviewed SARIF

The CodeQL SARIF for reviewed candidate `1a6512e` contains **zero** `js/missing-rate-limiting` results. The previous 67 findings were produced because the global API budget was implemented only with the project's custom middleware, which the CodeQL query did not model.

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

The reviewed SARIF has no `js/missing-rate-limiting` findings. The separate six `js/user-controlled-bypass` findings remain visible and are handled in the preceding section; they have not been dismissed.

## `js/file-system-race` — resolved in reviewed SARIF

The earlier test-only finding in `tests/bankTransferUpload.integration.js` identified a separate `stat(path)` followed by `readFile(path)` sequence. The integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported) and obtains metadata and content from that same file handle. The finding is absent from the SARIF for commit `1a6512e`.

## Validation

Project checks, CodeQL and Admin notification outbox checks succeeded on code-bearing candidate `ff5e44a` (Project checks PR run `52112902118`; CodeQL PR run `52112902336`; Outbox PR run `52112902130`). Backend unit tests and PostgreSQL integration/concurrency tests completed successfully, as did frontend lint/build, browser smoke and the Staging host-isolation policy job. The new auth request-shape and canonical JWT claim regression tests passed in the PostgreSQL integration suite. SARIF for exact SHA `ff5e44a` contains 6 results, all `js/user-controlled-bypass`: five are the Login/Register validation branches and one is the cookie-presence guard in `requireAuth`. There are zero `js/missing-rate-limiting` findings and no `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule IDs. These six findings remain visible and are not suppressed or dismissed. No Production deployment, database migration or live payment test is included in this work.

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

The global `express-rate-limit` store and the per-account custom limiter are process-local. `server.js` starts one Node.js listener and the known systemd deployment is one API service; this matches the current topology but counters reset on restart. A future multi-replica deployment requires a shared store such as Redis. The six remaining `js/user-controlled-bypass` findings are not dismissed and remain under manual review.

## File-system race follow-up

The receipt integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported), then obtains metadata and content from the same file handle. This removes the prior separate `stat(path)` then `readFile(path)` sequence that triggered `js/file-system-race` in the test fixture.
