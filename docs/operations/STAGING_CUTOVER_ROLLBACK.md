# Persoona Staging cutover and rollback

Last verified: 2026-12-28 (UTC)

## Current decision

**NOT READY for Staging acceptance or Production release.** Candidate preparation, backup recovery rehearsal, database identity/migration inspection and persistent upload mapping are verified. The active Staging API and frontend still use the old Live Staging checkout. The remaining activation blocker is the SSH identity's lack of narrowly scoped permission to restart the Staging API service. The approved deployment path no longer needs to edit, validate or reload Nginx. Payment Sandbox end-to-end acceptance has not yet been run.

This is a Staging-only runbook. It does not authorize or modify Production, enable live payments, merge PR #51, or make the PR Ready for Review. PR #51 must remain OPEN and Draft until the owner separately approves the completed release candidate.

## Verified topology and state

| Item | Verified value |
| --- | --- |
| Live Staging checkout | `/var/www/persoona-staging` |
| Candidate checkout | `/var/www/persoona-staging-candidate` |
| Live API process CWD | `/var/www/persoona-staging/back-end` |
| Candidate API working directory | `/var/www/persoona-staging-candidate/back-end` |
| Active API service | `persoona-staging-api.service` |
| Unit file | `/etc/systemd/system/persoona-staging-api.service` |
| Staging Nginx source | `/etc/nginx/conf.d/persoona-staging.conf` |
| Frontend vhost | `staging.persoona.ir` |
| Fixed Nginx document-root path (unchanged) | `/var/www/persoona-staging/front-end/dist` |
| Candidate build source directory | `/var/www/persoona-staging-candidate/front-end/dist` |
| Atomic frontend rollback sibling | `/var/www/persoona-staging/front-end/.persoona-candidate-dist-next` |
| API vhost | `staging-api.persoona.ir` |
| Staging API port | `5001` |

The latest successful host inspection, [run 52320193847](https://github.com/amirmk837/Bag-shop/actions/runs/52320193847), confirms the Staging API service is active but still runs from `/var/www/persoona-staging/back-end`. Nginx still serves `/var/www/persoona-staging/front-end/dist`; Candidate has not been activated.

The inactive Candidate frontend was refreshed successfully by the exact Staging-only marker commit `a024a9283808f09a8b2f58b1c09dc51d437cafb6`: the exact Vite configuration blob was installed, the frontend build produced 68 assets after transforming 278 modules, and the mapped-worktree checker passed. A private rollback archive of the previous Candidate dist/config was retained at `$HOME/persoona-staging-candidate-build-backups/20261228T145641Z-647647`. No API restart, Nginx reload, database write, Live upload change or Production operation occurred.

Candidate source checkout SHA: `c0c0ed141b66c59024673705ceff557eed44231d`. The 13 application source/build fingerprints match the triggering GitHub revision. Candidate tracked application files pass the mapped-worktree inspection.

## Completed and independently verified

- **Backup:** a protected Staging-only backup was created on 2026-12-27. Its directory uses mode `0700`; backup files and manifest use `0600`. The PostgreSQL custom dump is non-empty and has 304 TOC entries.
- **Upload archive recovery:** Live Staging archive (32 files) and original Candidate archive (30 files) passed SHA-256 manifest validation, extraction and exact relative-path/size/hash comparison. Temporary restore directories were removed. The original Candidate 30-file tree remains preserved at `/var/www/persoona-staging-candidate/back-end/public/uploads-preserved/20261228T140058Z-5774a6/uploads`.
- **Database restore rehearsal:** the dump was fully restored into a separate temporary PostgreSQL 16.16 cluster under the private backup directory. The restored database contained 31 public tables and all 61 recorded Prisma migrations. The temporary server was stopped and its data directory removed. The live Staging database was not changed. Evidence: [backup run 52191236815](https://github.com/amirmk837/Bag-shop/actions/runs/52191236815), [upload restore rehearsal run 52191664274](https://github.com/amirmk837/Bag-shop/actions/runs/52191664274), [isolated database restore run 52193163799](https://github.com/amirmk837/Bag-shop/actions/runs/52193163799).
- **Persistent uploads mapping:** Candidate `back-end/public/uploads` is a symlink to the existing Live Staging uploads directory. The independent inspector confirmed the same device/inode and service-account access. Live contents were left unchanged; Candidate's original 30-file directory remains preserved. Evidence: [mapping operation run 52310308029](https://github.com/amirmk837/Bag-shop/actions/runs/52310308029) and [post-mapping verification run 52312220287](https://github.com/amirmk837/Bag-shop/actions/runs/52312220287).
- **Database identity and migration history:** the latest read-only inspection confirmed the dedicated Staging database identity, `transaction_read_only=on`, and 61/61 Candidate migrations applied with matching checksums; no pending, failed, duplicate or mismatched migration rows were found. No migration or database write was performed.
- **Sandbox configuration:** the Staging payment settings row is enabled, provider is Zarinpal, sandbox mode is enabled, encrypted merchant credential is present and the Staging callback URL matches. This verifies configuration only, not a successful gateway transaction.
- **Candidate Checkout readiness:** the inactive Candidate frontend was built with `VITE_PAYMENT_FLOW_READY=true`, while the build metadata and Staging backend policy keep live payments disabled. The Candidate UI build is prepared but not served by Nginx. Evidence: [Staging frontend refresh and post-refresh diagnostics run 52320193847](https://github.com/amirmk837/Bag-shop/actions/runs/52320193847).
- **CI:** Project checks succeeded on push run [52320193879](https://github.com/amirmk837/Bag-shop/actions/runs/52320193879), and the Staging preflight succeeded on [run 52320193900](https://github.com/amirmk837/Bag-shop/actions/runs/52320193900). The Candidate host refresh and follow-up diagnostics succeeded on [run 52320193847](https://github.com/amirmk837/Bag-shop/actions/runs/52320193847). CodeQL/Outbox PR checks were still running when this record was updated; they must be verified against the exact final PR head before any review or merge.

## Latest exact-head CI and read-only Staging state — 2026-12-28

- Current integrated commit: `19dd2446b18dfe0a9fc3961bce32d8b5fd8ba869`; PR #51 remains OPEN and Draft.
- Exact-head PR checks: Project Checks [#52341811460](https://github.com/amirmk837/Bag-shop/actions/runs/52341811460), CodeQL [#52341811431](https://github.com/amirmk837/Bag-shop/actions/runs/52341811431) (zero new alerts), and Admin Outbox [#52341811596](https://github.com/amirmk837/Bag-shop/actions/runs/52341811596): PASS.
- Push checks: Project Checks [#52341802592](https://github.com/amirmk837/Bag-shop/actions/runs/52341802592), CodeQL [#52341802559](https://github.com/amirmk837/Bag-shop/actions/runs/52341802559), Staging runtime diagnostics [#52341802614](https://github.com/amirmk837/Bag-shop/actions/runs/52341802614), and Staging preflight [#52341802910](https://github.com/amirmk837/Bag-shop/actions/runs/52341802910): PASS.
- The no-reload static frontend exchange and its rollback tests pass. No host cutover was executed: the current service CWD remains the old Staging backend, and the static Nginx document-root still serves the old frontend content.
- The revised activation wrapper changes no Nginx config and performs no Nginx reload. It preserves the configured document-root path and atomically exchanges the complete static directory contents.



## Latest Candidate source synchronization — 2026-12-28

The inactive Candidate source checkout is now synchronized to
`c0c0ed141b66c59024673705ceff557eed44231d`. Exact-head Staging runtime diagnostics
[run 52351569836](https://github.com/amirmk837/Bag-shop/actions/runs/52351569836)
passed. The report confirms all 13 backend/frontend source fingerprints,
the 30-file preserved upload snapshot and Live-Staging upload symlink, Nginx
vhosts, asset roots, Staging database identity, and all 61 applied migration
checksums. Candidate source is ready for the separate root-owned cutover
procedure; it has not been activated.

Exact-head automation also passed: Project Checks
[run 52351569820](https://github.com/amirmk837/Bag-shop/actions/runs/52351569820),
Staging preflight
[run 52351569807](https://github.com/amirmk837/Bag-shop/actions/runs/52351569807),
CodeQL
[run 52351569793](https://github.com/amirmk837/Bag-shop/actions/runs/52351569793),
PR Project Checks
[run 52351587306](https://github.com/amirmk837/Bag-shop/actions/runs/52351587306),
PR CodeQL
[run 52351587330](https://github.com/amirmk837/Bag-shop/actions/runs/52351587330),
and Admin Notification Outbox
[run 52351587069](https://github.com/amirmk837/Bag-shop/actions/runs/52351587069).

The Staging API remains on the original Live Staging checkout
`/var/www/persoona-staging/back-end`; Nginx still serves the fixed
`/var/www/persoona-staging/front-end/dist` path. The source refresh did not
restart the API, reload Nginx, change a database, send a payment request or
touch Production. The root-owned cutover wrapper has been re-pinned to this
exact Candidate SHA but is not installed or executed. PR #51 remains OPEN and
Draft. A successful Candidate sync is not an operational payment acceptance
or authorization to deploy to Production.

## Remaining blockers

### 1. One-time restricted Staging administrator action

The current SSH identity can inspect Nginx with `nginx -T`, but cannot restart `persoona-staging-api.service`. The revised no-reload deployment path keeps the Nginx root directive and shared master untouched; the remaining host action is a one-time root-owned helper install and one exact sudoers entry. Do not bypass the restrictions or request blanket root access.

A fixed-path, no-argument root wrapper is provided in `.github/scripts/persoona-staging-cutover-root.sh`. The Nginx helper is read-only; `.github/scripts/staging-frontend-swap-root.py` prepares a merged static tree and atomically exchanges it at the existing Staging document-root path. The administrator should install the reviewed helpers and grant only `deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-cutover ""` as documented in [STAGING_ADMIN_ENABLEMENT.md](STAGING_ADMIN_ENABLEMENT.md). The wrapper verifies the existing backup and isolated database restore evidence, preserves root-only rollback copies, and has automated rollback for failed health checks. It never edits or reloads Nginx.

1. Verify the protected backup, database restore evidence, Candidate uploads symlink and preserved Candidate upload snapshot.
2. Save root-owned rollback copies of the current Staging systemd unit and drop-ins.
3. Confirm the effective Nginx configuration already uses the fixed Staging document-root path; do not edit or reload it.
4. Prepare a merged Candidate frontend beside the existing Staging `dist` directory. Preserve old hashed assets to avoid breaking open browser tabs, and reject conflicting asset names.
5. Atomically exchange the Candidate static tree with `/var/www/persoona-staging/front-end/dist` using `renameat2(RENAME_EXCHANGE)`. The configured Nginx root path is unchanged, so there is no Nginx reload.
6. Add a systemd drop-in changing only the `WorkingDirectory` of `persoona-staging-api.service` to `/var/www/persoona-staging-candidate/back-end`. Preserve the service user, EnvironmentFile, port, environment and all other settings.
7. Run `systemctl daemon-reload`, restart only `persoona-staging-api.service`, and verify the process CWD is the Candidate backend.
8. Run Staging-only core health checks. On any failure, atomically restore the previous frontend directory and original Staging systemd drop-in state, then restart only the Staging API on the old checkout.
9. Keep the old static tree, Candidate checkout, preserved uploads and verified backups until Staging acceptance is signed off.

The wrapper must reject any Production target, especially `persoona-api`, `/var/www/persoona`, Production database identifiers and Production virtual hosts. It must not print secrets or connection strings. A Staging API restart may cause a brief Staging-only interruption; this topology is single-instance and no zero-downtime API cutover is claimed.

**Nginx boundary:** this implementation does not edit Nginx configuration and does not reload the Nginx master. It changes only the static files at the already-configured Staging root through an atomic directory exchange. If the filesystem lacks `renameat2(RENAME_EXCHANGE)`, the helper fails closed before switching the frontend.

Detailed current paths and the privilege audit are also recorded in [STAGING_ADMIN_ENABLEMENT.md](STAGING_ADMIN_ENABLEMENT.md).

### 2. Staging acceptance after activation

After the administrator action, rerun the protected runtime diagnostics and Staging preflight. Require all of the following before calling Candidate accepted:

- Active API process CWD is exactly `/var/www/persoona-staging-candidate/back-end`.
- Nginx's configured Staging document-root remains exactly `/var/www/persoona-staging/front-end/dist` (unchanged); the index served from that path must match the Candidate build's SHA-256.
- `persoona-staging-api.service` is active and its effective environment remains Staging-only: `STAGING_ENVIRONMENT=true`, `PORT=5001`, `ZARINPAL_SANDBOX=true`, `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`, and the Staging callback URL.
- Frontend, backend and Products API return valid successful responses.
- Product/category pages and product images load; an admin test upload can be written and read back through the Staging API; no customer or Live upload content is altered.
- Customer and admin smoke tests pass. Outbox events are processed without duplicate or stuck payment/order notifications.
- Execute the Zarinpal Sandbox flow end-to-end: create StartPay request, follow the redirect, return through callback, verify the transaction on the server, require the provider's successful verification response and a non-empty reference ID, and confirm the order is marked Paid only from server-side verification. Repeat the callback to verify idempotency and confirm no duplicate payment/order effects.
- Preserve the successful test evidence and rollback point. Do not use a real card or make a live charge during Sandbox acceptance.

The Staging payment configuration is prepared, but no successful StartPay/redirect/callback/Verify round-trip has yet been evidenced. Do not describe the gateway as payment-tested until this acceptance passes.

## Rollback

Trigger rollback if the Candidate API fails to start, Staging health checks fail, product images/uploads are unavailable, customer/admin smoke tests fail, outbox processing becomes unsafe, or Sandbox payment behavior deviates from expectations.

1. Stop further Staging acceptance traffic and record sanitized error metadata.
2. Atomically exchange the saved original frontend directory back into the existing Staging document-root path.
3. Restore the original Staging systemd drop-in state from the secured rollback snapshot.
4. Run `systemctl daemon-reload` only if the unit/drop-in changed, then restart only `persoona-staging-api.service`.
5. Verify the API process CWD is again `/var/www/persoona-staging/back-end`; verify Nginx still uses `/var/www/persoona-staging/front-end/dist` and that the original frontend index is served; recheck frontend, backend, Products API and existing uploads.
6. Keep Candidate, logs, backups and preserved uploads for diagnosis. Do not delete the uploads symlink target, either upload archive, database backup or old checkout.
7. Database restore is a separate approved operation. Do not delete migration records, drop tables, reset the database or use `prisma db push`. Restore a database only under a separately reviewed plan with an explicit data-loss window.

## Scope and release boundary

- SEO work is explicitly excluded from the owner's release scope. Sitemap, prerender and canonical checks are not acceptance gates for this release.
- PR #51 currently remains OPEN and Draft. Its size requires review before it is marked Ready; do not merge it without the owner's explicit approval.
- Production service, database, Nginx, secrets, merchant credentials, payment mode and customer data have not been changed by this Staging work. Production cutover and enabling live Zarinpal payments require separate explicit authorization after Staging acceptance.
