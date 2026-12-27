# Staging Cutover and Rollback Runbook

Last reviewed: 2026-12-27 (UTC)

## Purpose and safety boundary

This runbook describes a reversible, **Staging-only** switch from the old checkout
`/var/www/persoona-staging` to the prepared Candidate checkout
`/var/www/persoona-staging-candidate`.

It is a plan, not an authorization to execute it. No step in this document authorizes
Production changes, DNS/firewall changes, live Zarinpal payments, destructive database
operations, or deletion of existing uploads. PR #51 must remain OPEN and Draft until
all release gates and human review are complete.

Never run `git reset --hard`, `git clean`, bulk copy-overwrite, or a command that
replaces the old checkout. Preserve every existing untracked file, including product
and site uploads, `front-end/.env.production`, generated dist backups, and the
unexpected file named `===` reported in the earlier Staging status output.

## Verified deployment topology

The following facts are recorded from the Staging operator inspection and Candidate
source review; they must be rechecked immediately before a real cutover:

- systemd unit: `persoona-staging-api.service`
- service user: `deploy`
- current WorkingDirectory: `/var/www/persoona-staging/back-end`
- current ExecStart: `/usr/bin/node server.js`
- EnvironmentFile path: `/etc/persoona-staging/api.env` (never print or copy its contents)
- current API process was observed with PID `491202`; do not assume that PID remains current.
- Candidate backend: `/var/www/persoona-staging-candidate/back-end`
- Candidate frontend build: `/var/www/persoona-staging-candidate/front-end/dist`
- Staging API host: `staging-api.persoona.ir`, proxied to local port `5001`
- Staging frontend host: `staging.persoona.ir`
- Production hosts and services must not be changed.

The Candidate `server.js` binds to `127.0.0.1` and starts the Outbox worker plus
periodic order/transfer jobs. Staging configuration pins `PORT=5001`; another
Staging instance cannot currently be started on a second port. **Do not attempt a
parallel Candidate service or an improvised port override.** The current topology
therefore does not provide blue/green API activation. Restarting the one Staging API
service may cause a brief Staging API interruption; no zero-downtime guarantee is
made. This does not justify changing Production.

## Hard preconditions — all must be PASS

1. **Current evidence:** run the read-only diagnostics in
   [STAGING_RUNTIME_DIAGNOSTICS.md](STAGING_RUNTIME_DIAGNOSTICS.md) against both
   Live and Candidate roots. Capture the old service PID/CWD, effective allowlisted
   environment, filtered Nginx directives for both Staging hostnames, and all four
   upload/dist footprints. Review the output before proceeding.
2. **Candidate integrity:** verify the Candidate branch, exact approved commit,
   clean tracked/untracked state and successful Project Checks, SEO, Outbox and
   CodeQL workflows. Do not assume the branch name alone identifies the tested code.
3. **Persistent uploads:** the old live upload store is
   `/var/www/persoona-staging/back-end/public/uploads`. Candidate upload code uses
   `public/uploads` relative to the backend WorkingDirectory; the site-upload helper
   resolves under the Candidate backend source tree. Before activation, the Candidate
   `back-end/public/uploads` path must resolve to the preserved persistent Staging
   upload store (for example through an explicitly reviewed mount or symlink).
   Compare the complete trees and the four app subdirectories: `products`,
   `banners`, `site` and `footer-trust`. The read-only inventory now compares
   relative paths and SHA-256 contents but prints only counts, never filenames,
   hashes or asset contents. Candidate may safely reuse the Live store only when
   every Candidate file exists unchanged in Live and neither tree contains
   symlinks. Live-only files are preserved by that mapping; any Candidate-only
   file, content mismatch or symlink blocks the operation and requires a separate
   reconciliation plan. Do not replace or create a symlink over a non-empty
   Candidate path before this check. Verify permissions for service user `deploy`.
   A checksum comparison is not a restorable backup.
4. **Backups and restore:** obtain a verified, restorable backup/snapshot of the
   Staging database and the persistent upload store. Securely preserve the current
   systemd unit/drop-ins and Staging Nginx configuration for rollback. Do not expose
   EnvironmentFile or secret contents in logs, tickets or chat. A backup that has
   not been restore-tested is not a proven rollback point.
5. **Database compatibility:** inspect the actual Staging `_prisma_migrations`
   history/checksums and Candidate migration status using a protected procedure
   that does not print `DATABASE_URL` or any credentials. The migration safety CI
   gate is not proof of the live database state. Do not apply migrations as part of
   a blind code switch. Any required Candidate migrations need a separate approved
   Staging database step after backup/restore verification; never reset the database
   or use `prisma db push`.
6. **Nginx isolation:** inspect the complete Staging frontend and API virtual hosts
   with an authorized operator. Confirm the frontend `root` belongs only to
   `staging.persoona.ir` and the API vhost proxies `staging-api.persoona.ir`
   to the Staging backend. In this application, `front-end/src/services/api.js`
   prefixes relative `/uploads/...` image paths with the API origin, and
   `back-end/src/app.js` serves `/uploads` through Express from
   `public/uploads`. Therefore an upload `alias` in the frontend vhost is **not**
   expected; do not add one just to compensate for the old WorkingDirectory.
   Confirm the API route reaches the correct Staging process, the public response
   headers match the Candidate policy after activation, and Production virtual
   hosts are unchanged. The filtered diagnostic redacts upstream targets and is
   an aid, not a substitute for reviewing the complete configuration when editing it.
7. **Rollback decision:** identify the operator authorized to switch the service,
   the exact old WorkingDirectory and frontend root, the secured config backup
   locations, the database restore point, and the decision threshold for rollback.
   If any item is unknown, stop without making changes.

## Planned Staging activation sequence

Perform these actions only after all hard preconditions pass and the owner explicitly
approves this Staging-only operation.

1. Record a final baseline: public Staging frontend, API root, Products API, Sitemap
   headers/body, one product and one category page, current service state, current
   Nginx config test result, and upload/dist metadata. Keep Production endpoints
   out of the test list.
2. Prepare the Candidate persistent upload path. If and only if a reviewed plan
   confirms that the Candidate path is empty or safely replaceable, connect it to
   the existing persistent upload store using the approved mount/symlink method.
   Verify `readlink -f` for the Candidate root and each required upload subdirectory;
   verify the service user can read/write the intended store. Do not move or copy
   the old upload store.
3. Confirm Candidate dependencies and build state: backend `npm ci`, Prisma Client
   generation/validation as required, frontend Staging build with the exact two
   origins, and a non-empty Candidate `front-end/dist/index.html`. The current
   tracked settings must remain:
   - `VITE_API_URL=https://staging-api.persoona.ir/api`
   - `VITE_SITE_ORIGIN=https://staging.persoona.ir`
   Do not commit the generated `.env.staging`.
4. Apply only the separately approved Staging migrations, if required by the Candidate,
   with the verified Staging backup in place. Confirm the migration result and
   application compatibility. Never roll back by deleting migration records or
   dropping the additive schema. A code rollback after a migration is allowed only
   after backward compatibility has been verified.
5. Change only the Staging API systemd WorkingDirectory to
   `/var/www/persoona-staging-candidate/back-end`, preserving the existing Staging
   service identity, protected EnvironmentFile path and exact Staging environment.
   Keep the old checkout intact. Validate the systemd unit before activation, then
   restart only `persoona-staging-api.service`. Because this is a single-instance
   service, expect a possible short API interruption and check service health
   immediately. Do not start a second copy.
6. Change only the `staging.persoona.ir` frontend Nginx root to
   `/var/www/persoona-staging-candidate/front-end/dist`, keeping its current TLS
   and SPA routing. Do not add or move an upload alias to this host: image URLs are
   served from the API origin. Leave the Staging API proxy and all Production
   virtual hosts untouched unless a separate, reviewed Staging-only correction is
   explicitly approved. Run `nginx -t`; reload Nginx only if the configuration
   test succeeds.
7. Run the full GitHub Actions Staging preflight. Require HTTP 200 for frontend,
   backend and Products API, `Cache-Control: no-store`, marker
   `X-Persoona-Sitemap-Policy: staging-no-store-v1`, Staging-only product/category
   Sitemap URLs, and prerendered page title/canonical checks. Then perform approved
   Staging-only smoke tests for customer login, product image display, admin upload,
   site/footer-trust image reads and payment Sandbox initiation/verification.
8. Observe service logs and error rate. Confirm the Outbox worker is running and no
   duplicate or stuck event pattern is present. Verify a newly uploaded test image
   is written to the persistent store and is visible after a service restart test
   only if separately approved. Keep the old checkout and rollback configuration
   available until acceptance is signed off.

## Rollback sequence

Trigger rollback if the API fails to start, Staging health checks fail, Sitemap still
emits Production URLs/cache policy, static assets/uploads return errors, or payment
Sandbox behavior deviates from the documented expectations.

1. Stop further Staging acceptance traffic and record the failing response/log
   metadata without printing secrets.
2. Restore the exact previous Staging frontend Nginx configuration/root and run
   `nginx -t`. Reload Nginx only after the test passes.
3. Restore the previous systemd WorkingDirectory and original Staging service
   settings from the secured snapshot. Run `systemctl daemon-reload` only if unit
   configuration changed, then restart only `persoona-staging-api.service`.
4. Verify the API is again running from
   `/var/www/persoona-staging/back-end`, and re-check Staging frontend/API health,
   Sitemap response and existing product/site uploads.
5. Keep the Candidate checkout, diagnostic output and failed logs for investigation.
   Do not delete the Candidate path, upload symlink/mount, or backups during rollback.
6. **Database rollback is separate.** Do not remove migration rows or drop tables.
   Restore the database only under a separately approved restore procedure with a
   clear data-loss window and verified backup. If additive migrations were applied,
   restore the previous application only if it is compatible with the new schema.

## Acceptance record

Do not mark Staging complete until all evidence below is attached to the release record:

- [ ] Read-only runtime, Nginx and persistent asset diagnostics reviewed.
- [ ] Candidate SHA and clean state independently verified.
- [ ] Old upload store preserved and Candidate paths resolve to the approved persistent store.
- [ ] Staging DB backup/restore and migration-history/checksum checks passed.
- [ ] Only Staging systemd/Nginx configuration changed; Production unchanged.
- [ ] Nginx config test and systemd service health passed.
- [ ] Staging preflight completed successfully, including Sitemap policy marker and canonical checks.
- [ ] Product, category, upload, admin and payment Sandbox smoke tests passed.
- [ ] Rollback point retained and Staging owner accepted the result.

**Current decision: NOT READY.** The operational facts needed to satisfy these preconditions
have not all been supplied or verified. This document does not instruct an operator
to cut over now.
