# CodeQL security triage

**Reviewed candidate:** `feature/persoona-completion-pass`  
**Reviewed SARIF:** commit `1cef3d2bf0b31f764cd4fdaea93397d25e40082e`  
**Result count:** 74 findings (67 `js/missing-rate-limiting`, 7 `js/user-controlled-bypass`). `js/path-injection`, `js/http-to-file-access` and `js/file-system-race` are absent from this SARIF.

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

## `js/user-controlled-bypass` (7 findings)

These findings point to conditions involving request values, but the reviewed request values do not directly establish a privileged identity or a paid order:

- `controllers/auth.controller.js`: login credentials are passed to `loginUser`, which loads the account from the database, checks active/deleted state and compares the password with bcrypt. Registration validates username, phone and password and creates accounts with role `USER` and no admin permissions.
- `middlewares/auth.middleware.js`: the authentication cookie is decoded and the JWT signature is verified by `verifyToken`; the subject and token version are validated against the database, and inactive/deleted accounts are rejected. Permission checks use the database-loaded user.
- `services/paymentCallback.service.js`: the callback's `Status` value selects the failure path; a success status does not itself mark an order paid. The server verifies the stored authority, merchant snapshot, amount and provider response, and requires a valid provider reference before the transaction can mark the order paid.

These are assessed as likely data-flow false positives based on the current code path, not suppressed findings. Re-review if these flows change.

### Negative-test coverage for the reviewed flows

- `tests/authSecurity.integration.js` exercises the real registration and login controllers against the disposable PostgreSQL CI database. It submits forged `role`, `permissions`, `isActive` and `tokenVersion` fields and asserts that the stored account remains `USER` with no admin permissions; a wrong password returns 401 without issuing a cookie.
- The same integration test signs a valid JWT whose role claim says `ADMIN` for that customer account. `requireAuth` must reload the account from PostgreSQL, restore the actual `USER` role, and the privileged permission middleware must return 403.
- The integration test also rejects duplicate authentication cookies, malformed percent-encoding, a tampered signature, a revoked token version and an inactive account.
- `tests/jwtTokens.test.js` now explicitly rejects JWTs with an untrusted issuer, audience or signing algorithm, in addition to signature tampering and weak secrets.
- `tests/paymentLifecycle.integration.js` already verifies that a browser-supplied `NOK` callback does not invoke Verify (zero calls), that a Verify timeout stays pending, and that a negative Verify code without a reference cannot change either payment or order to `PAID`.

The tests passed in the Backend Project checks on candidate `b98d929` (PostgreSQL auth-security integration: `ok`; JWT issuer/audience/algorithm: `ok`; authenticated-account limiter isolation: `ok`). The SARIF on this same candidate contains 74 findings: 67 `js/missing-rate-limiting` and 7 `js/user-controlled-bypass`; no `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule IDs are present. These tests strengthen the evidence for the current triage; they do not suppress the seven alerts.

## `js/missing-rate-limiting` (67 findings)

All `/api` requests pass through the global `createRateLimiter` middleware in `src/app.js` before route handlers are mounted (1,200 requests per IP per 15 minutes). A separate admin-prefix limiter is also applied to `/api/admin` (600 requests per IP per 15 minutes).

Additional, narrower route limits include:
- login: 8 per 15 minutes; registration: 5 per hour;
- online payment start: 5 per 10 minutes; callback: 30 per minute; payment status: 60 per minute;
- bank-transfer start: 10 per 10 minutes; receipt submission: 5 per 10 minutes;
- customer comments/support messages: 6 per 10 minutes;
- footer trust admin operations: 60 per 15 minutes;
- site settings updates: 30 per 15 minutes;
- admin analytics and dashboard reads: 120 per 15 minutes per authenticated admin;
- admin notifications: 300 per 15 minutes per authenticated admin (allows normal polling);
- admin page-visit/activity endpoints: 240 per 15 minutes per authenticated admin;
- admin management: 20 per 15 minutes, with a separate 10 per 15 minutes for staff mutations;
- admin order reads: 180 per 15 minutes; order/payment/inventory mutations: 60 per 15 minutes;
- admin customer reads: 120 per 15 minutes; customer updates/deletions: 30 per 15 minutes;
- customer bank-transfer status reads: 60 per 15 minutes; private receipt reads: 30 per 15 minutes;
- customer cart reads: 180 per 15 minutes; cart mutations: 60 per 15 minutes per account;
- customer order reads: 120 per 15 minutes; order creation: 10 per 15 minutes per account;
- authenticated session reads: 120 per 15 minutes; logout operations: 30 per 15 minutes per account;
- customer address reads: 60 per 15 minutes; address writes: 20 per 15 minutes per account;
- customer support conversation reads: 60 per 15 minutes per account;
- customer feedback writes: 10 per 15 minutes per account, alongside the existing 6 per 10 minutes per IP;
- customer support ticket/message mutations: 20 per 15 minutes per account, alongside the existing per-IP write budget.
- admin feedback/support reads: 120 per 15 minutes; feedback/support mutations: 60 per 15 minutes per admin;
- public product-comment and support-settings reads: 120 per 15 minutes per IP;
- public bank-transfer account/settings reads: 120 per 15 minutes per IP.

The latest route review found that cart and order routes, authenticated session/address routes, customer support reads, feedback moderation/support administration, and public feedback/bank-transfer lookups had either only the broad API budget or no closer endpoint budget. Per-account, per-admin, and public-IP budgets have now been added at those route boundaries. Existing guards on product/category/banner/upload, FAQ/about, payment, site settings, footer trust, social links and bank-transfer administration remain in place. The bank-transfer upload integration finding is confined to a temporary localhost-only test handler, not a production route.

The CodeQL results remain because its query does not infer the project's custom middleware as a known route-level rate-limiter model. The alerts are therefore not dismissed merely because a wrapper exists: the per-route defaults and endpoint-specific budgets must still be reviewed as the API evolves.

**Operational limitation:** the current limiter stores buckets in a bounded in-process `Map`. Limits are per running Node.js process and are not shared across replicas or restarts. A multi-instance deployment requires a shared store (for example Redis) and explicit proxy/IP configuration. Production topology must be confirmed before treating this limiter as distributed protection.

## `js/file-system-race` — resolved in reviewed SARIF

The earlier test-only finding in `tests/bankTransferUpload.integration.js` identified a separate `stat(path)` followed by `readFile(path)` sequence. The integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported) and obtains metadata and content from that same file handle. The finding is absent from the SARIF for commit `b98d929`.

## Validation

Project checks, CodeQL and Admin notification outbox checks succeeded on candidate `b98d929` (Project checks PR run `52109380490`; CodeQL PR run `52109380493`; Outbox PR run `52109380452`). Backend unit tests and PostgreSQL integration tests completed with zero failures and zero skipped tests. The authenticated-account limiter isolation test and PostgreSQL auth-security integration test both reported `ok`. SARIF contains 74 results: 67 `js/missing-rate-limiting` and 7 `js/user-controlled-bypass`; no `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule ID was present. No production deployment, database migration or live payment test is included in this work.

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

Candidate `26e96c0` adds account-scoped write limits for customer feedback and support mutations, in addition to the prior IP-scoped message budget. The route-level guards are intentionally layered: IP budgets limit anonymous/account-creation abuse while account budgets stop one signed-in account from exhausting or bypassing another account's allowance. The latest reviewed candidate `1cef3d2` changes only security/release documentation after the route-control code at `b98d929`; the SARIF run was repeated on `1cef3d2`.

The limiter remains process-local; these controls do not provide cross-replica enforcement. `server.js` currently starts a single Node.js listener and the current systemd deployment is documented as one API service. A process restart clears its in-memory counters; multiple API replicas would require a shared store such as Redis before per-account budgets could be treated as cluster-wide. CodeQL's route-level findings may remain because this custom middleware is not modeled by its query. The follow-on security tests and complete CI passed on reviewed candidate `1cef3d2`: Project checks PR run `52109690007`, CodeQL PR run `52109690060` and Outbox PR run `52109690009` all succeeded. SARIF for `1cef3d2` contains 74 results: 67 `js/missing-rate-limiting` and 7 `js/user-controlled-bypass`; no `js/path-injection`, `js/http-to-file-access`, `js/file-system-race` or other rule IDs were present. The additional route guards do not change the CodeQL count because the query does not model this custom middleware. The alerts remain visible and are not suppressed.

## File-system race follow-up

The receipt integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported), then obtains metadata and content from the same file handle. This removes the prior separate `stat(path)` then `readFile(path)` sequence that triggered `js/file-system-race` in the test fixture.
