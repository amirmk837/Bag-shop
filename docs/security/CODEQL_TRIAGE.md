# CodeQL security triage

**Reviewed candidate:** `feature/persoona-completion-pass`  
**Reviewed SARIF:** commit `2a8917a6564faa3d85342234bf80e6df4736b4b3`  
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

## `js/missing-rate-limiting` (67 findings)

All `/api` requests pass through the global `createRateLimiter` middleware in `src/app.js` before route handlers are mounted (1,200 requests per IP per 15 minutes). A separate admin-prefix limiter is also applied to `/api/admin` (600 requests per IP per 15 minutes).

Additional, narrower route limits include:
- login: 8 per 15 minutes; registration: 5 per hour;
- online payment start: 5 per 10 minutes; callback: 30 per minute; payment status: 60 per minute;
- bank-transfer start: 10 per 10 minutes; receipt submission: 5 per 10 minutes;
- customer comments/support messages: 6 per 10 minutes;
- footer trust admin operations: 60 per 15 minutes;
- site settings updates: 30 per 15 minutes.

The CodeQL results remain because its query does not infer the project's custom middleware as a known route-level rate-limiter model. The alerts are therefore not dismissed merely because a wrapper exists: the per-route defaults and endpoint-specific budgets must still be reviewed as the API evolves.

**Operational limitation:** the current limiter stores buckets in a bounded in-process `Map`. Limits are per running Node.js process and are not shared across replicas or restarts. A multi-instance deployment requires a shared store (for example Redis) and explicit proxy/IP configuration. Production topology must be confirmed before treating this limiter as distributed protection.

## `js/file-system-race` — resolved in reviewed SARIF

The earlier test-only finding in `tests/bankTransferUpload.integration.js` identified a separate `stat(path)` followed by `readFile(path)` sequence. The integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported) and obtains metadata and content from that same file handle. The finding is absent from the SARIF for commit `2a8917a`.

## Validation

Project checks and the PR CodeQL workflow succeeded on commit `2a8917a` (Project checks run `52106210047`; CodeQL run `52106210084`). SARIF contains 74 results: 67 `js/missing-rate-limiting` and 7 `js/user-controlled-bypass`. No `js/path-injection`, `js/http-to-file-access` or `js/file-system-race` result was present. No production deployment, database migration or live payment test is included in this work.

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

These route budgets are keyed by the authenticated admin user ID, with a client-IP fallback if the authenticated identity is unexpectedly unavailable. They complement (rather than replace) the global 1,200/15-minute API budget and 600/15-minute `/api/admin` budget. Existing stricter limits for payment settings, footer trust badges, site settings, login, registration, payments, bank-transfer submission and support messages remain in place.

## File-system race follow-up

The receipt integration test now opens the generated receipt once (using `O_NOFOLLOW` where supported), then obtains metadata and content from the same file handle. This removes the prior separate `stat(path)` then `readFile(path)` sequence that triggered `js/file-system-race` in the test fixture.
