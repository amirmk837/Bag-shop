# Staging Cutover and Rollback Runbook

Last reviewed: 2026-12-28 (UTC)

## Latest read-only baseline — 28 Dec 2026

The latest successful host inspection is Staging Runtime Diagnostics run 52178335136, on Candidate source validation from PR head 222b256b9a7b1a6901313a8d2a1da7e10c4ca84e. This was an inspection only; it did not switch or restart the service.

- Active service: persoona-staging-api.service, PID 491202 at inspection time, process CWD /var/www/persoona-staging/back-end. Live checkout SHA 056a540ffd10ec393461365aaa4c4826db546baa. Live Git tree: 0 tracked changes and 118 untracked paths; preserve every path and re-count immediately before any operation.
- Candidate checkout: /var/www/persoona-staging-candidate at a13e4c5d7f957eec34911e552495717f5167a9fc. It is not the active service WorkingDirectory. The PR head is 158 commits ahead, but the GitHub compare contains only operational tooling/workflows, docs/security docs and back-end/.gitignore changes; there are no Frontend/Backend application or Prisma migration source changes. The diagnostics compare eight exact Git object identifiers (backend src, prisma, public assets, server.js, package manifest/lock, Prisma config and full frontend tree) to the current GitHub commit; all eight pass. This verifies application-source parity despite the docs/operations-only commit difference.
- Runtime allowlist: all eight values pass (NODE_ENV=production, STAGING_ENVIRONMENT=true, PORT=5001, Staging FRONTEND_URL/FRONTEND_ORIGINS, ZARINPAL_SANDBOX=true, ZARINPAL_LIVE_PAYMENTS_ALLOWED=false, and the Staging payment callback URL). Secret values and DATABASE_URL are not read or printed.
- Nginx: the read-only parser finds the shared HTTP port-80 block for the two Staging names, a TLS API block for staging-api.persoona.ir, and a TLS frontend block for staging.persoona.ir. The frontend root still points to /var/www/persoona-staging/front-end/dist. The sanitized API TLS output contains no visible Cache-Control/X-Persoona header, expires, proxy-cache, or hide-header directive. Raw config and upstream targets remain redacted; this inspection did not edit or reload Nginx.
- Asset integrity: Live Uploads 32 files; Candidate Uploads 30. All 30 shared paths match SHA-256, Candidate-only paths 0, content mismatches 0, and Live-only paths 2 (one product file and one site file). Products 28/27; banners 3/3 identical; site 1/0; footer-trust 0/0. Neither original tree has internal symlinks. Candidate is a content-identical subset of Live.
- Asset mapping: Candidate upload root is not a symlink and is a separate device/inode from Live. The service account has rwx access and both mounts are read-write, but the mapping result is SEPARATE DIRECTORIES and remains a cutover blocker. No path was copied, moved, renamed, linked, or deleted.
- Frontend dist: Live 116 files / 9,097,503 bytes; Candidate 117 files / 9,106,395 bytes. Both have index.html; Nginx still serves the Live dist.
- Public Staging core-health checks have returned HTTP 200 for frontend, backend and Products API. SEO-only Sitemap, prerender and canonical diagnostics are excluded from this release's acceptance criteria by owner direction; no SEO remediation is planned.
- The read-only Staging DB inspection [run 52179702335](https://github.com/amirmk837/Bag-shop/actions/runs/52179702335) confirmed the dedicated `persoona_staging` database, a non-Production role, and `transaction_read_only=on`; all **61/61** Candidate migration checksums match, with zero pending, DB-only, failed, duplicate or mismatched rows. No schema/data write or migration occurred. DB host/credential independence, backup/restore, service restart, Nginx edit/reload, upload mapping, payment acceptance and Production operations remain unperformed.

**Decision: NOT READY FOR CUTOVER.** The source code is ready and Candidate application trees match the tested GitHub code, but the running service still uses the old checkout, Candidate Upload storage is not mapped to Live, Live Upload and Candidate Upload each contain unique operational state, and no restorable DB/Upload backup or live migration-history verification has been evidenced. Keep PR #51 OPEN and Draft. A controlled Staging-only cutover still requires explicit approval after every hard precondition below passes.


## Purpose and safety boundary

This runbook describes a reversible, **Staging-only** switch from the old checkout
`/var/www/persoona-staging` to the prepared Candidate checkout
`/var/www/persoona-staging-candidate`.

It is a plan, not an authorization to execute it. No step in this document authorizes
Production changes, DNS/firewall changes, live Zarinpal payments, destructive database
operations, or deletion of existing uploads. PR #51 must remain OPEN and Draft until
all release gates and human review are complete.

Never run `git reset --hard`, `git clean`, bulk copy-overwrite, or a command that
replaces the old checkout. The latest read-only status count for the Live root is
**118 untracked paths** and zero tracked changes; their names and contents were
intentionally withheld. Preserve all 118 paths, including product/site uploads,
`front-end/.env.production`, generated dist backups, the previously observed file
named `===`, and any other untracked path. Do not infer that the earlier short list
was exhaustive. Recheck the count immediately before cutover, because it may change.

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
   upload/dist footprints. Review the output before proceeding. SEO-only Sitemap,
   prerender and canonical metadata are not release gates.
2. **Candidate integrity:** verify the Candidate branch, exact approved commit,
   clean tracked/untracked state and successful Project Checks, SEO, Outbox and
   CodeQL workflows. Do not assume the branch name alone identifies the tested code.
3. **Persistent uploads:** the old Live store is
   `/var/www/persoona-staging/back-end/public/uploads`; Candidate uses
   `public/uploads` relative to the backend WorkingDirectory. The latest read-only
   comparison found Live **32** files and Candidate **30**; all 30 shared paths
   match by SHA-256, Candidate-only paths are 0, content mismatches are 0, and
   Live-only paths are 2. The three banner files are identical; Live has one site
   asset while Candidate has no `site` directory; `footer-trust` is empty in Live
   and absent in Candidate. Both original trees had zero internal symlinks.
   Candidate is a content-identical subset of Live, but its populated directory
   must be preserved before mapping. After a separate restorable Candidate-upload
   snapshot is verified, an approved cutover may atomically rename Candidate's
   `back-end/public/uploads` to a unique timestamped backup at
   `back-end/public/uploads-preserved/<UTC timestamp>/uploads`. This backup path
   is explicitly ignored by `back-end/.gitignore` and is outside Express's
   `public/uploads` static root. Create the timestamp directory first; verify the
   source and backup parent have the same device ID, that the destination does not
   exist, and that the parent is writable. If device IDs differ, stop; do not allow
   `mv` to fall back to a cross-filesystem copy/delete. Then create a symlink at
   the original Candidate upload path to the Live store. Never move or copy the
   Live upload store. Before restarting the service, run
   `.github/scripts/inspect-staging-upload-mapping.sh` as `deploy` and require
   `SAME UNDERLYING DIRECTORY`, `Candidate root symlink: yes`, and
   `Permission result: PASS` (rwx access and read-write mounts). Pre-cutover
   `SEPARATE DIRECTORIES` is expected and is not a successful mapping. If any
   step fails before activation, remove only the newly created Candidate upload
   symlink (never recursively delete its target) and atomically restore the
   preserved Candidate directory. Any Candidate-only file, content mismatch or
   symlink inside either original upload tree blocks this plan and requires
   reconciliation; the one approved Candidate root symlink after mapping is the
   expected exception. The preserved Candidate directory is not a restorable
   backup; verify the separate snapshots and rollback point before activation.
4. **Backups and restore:** obtain a verified, restorable backup/snapshot of the
   Staging database and the persistent upload store. Securely preserve the current
   systemd unit/drop-ins and Staging Nginx configuration for rollback. Do not expose
   EnvironmentFile or secret contents in logs, tickets or chat. A backup that has
   not been restore-tested is not a proven rollback point.
5. **Database compatibility:** a preliminary protected read-only audit [run 52179702335](https://github.com/amirmk837/Bag-shop/actions/runs/52179702335) historically reported 61/61 Candidate migration checksums matching Staging, but that run predates independent database host/role pin enforcement and is not sufficient as the final identity gate. The current hardened workflow requires independently sourced GitHub Actions secrets `STAGING_DATABASE_HOST` and `STAGING_DATABASE_ROLE` (from the trusted hosting/database control plane, not copied from `DATABASE_URL`). It rejects missing or mismatched values before attempting any PostgreSQL connection. Latest exact-head diagnostic [run 52181332525](https://github.com/amirmk837/Bag-shop/actions/runs/52181332525) reports both pins absent and correctly records **BLOCKED — no connection attempted**. After configuring the two pins, rerun the read-only inspector and require the dedicated DB name `persoona_staging`, the pinned non-Production role/host, `transaction_read_only=on`, and matching migration checksums before cutover. The helper never prints `DATABASE_URL` or connection details and performs no writes. This still does not prove backup recoverability or independent Production encryption keys/storage. Do not apply migrations as part of a blind code switch. Any future Candidate migration requires a separate approved Staging database step after backup/restore verification; never reset the database or use `prisma db push`.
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
2. Prepare the Candidate persistent upload path. The current Candidate
   `back-end/public/uploads` is non-empty (30 files) and must not be overwritten.
   After the Candidate-upload snapshot/restore test and final SHA-256 subset check
   pass, preserve the original Candidate directory under a unique timestamped
   backup path at
   `/var/www/persoona-staging-candidate/back-end/public/uploads-preserved/<UTC timestamp>/uploads`.
   Create the timestamp directory first; verify the source and backup parent have
   the same device ID and the target path is unused. This path is ignored by
   `back-end/.gitignore` and is outside Express's `public/uploads` static root.
   Then create the reviewed symlink from the original Candidate upload path to
   `/var/www/persoona-staging/back-end/public/uploads`. This retains the Candidate
   directory as a recoverable backup and exposes all Live assets—including the two
   Live-only files—to the Candidate service. Never move or copy the Live upload
   store. Verify `readlink -f` for the Candidate root and each application
   subdirectory, then run
   .github/scripts/inspect-staging-upload-mapping.sh as deploy; require
   SAME UNDERLYING DIRECTORY and Permission result: PASS (rwx access and
   read-write mounts). These checks verify path identity, Unix access bits and
   mount flags only; they do not prove a successful file create/write or account
   for SELinux, ACL, quota or free-space failures. Do not restart the service if
   permissions are NOT VERIFIED or the two roots still report as separate. Keep
   the Candidate backup until Staging acceptance and rollback sign-off.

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
7. Run the Staging core-health preflight. Require HTTP 200 for the frontend,
   backend root and Products API, with valid HTML/JSON responses. Then perform
   approved Staging-only smoke tests for customer login, product and category page
   availability, image display, admin upload, site/footer-trust image reads and
   payment Sandbox initiation/verification. SEO metadata, Sitemap and canonical
   checks are explicitly excluded.
8. Observe service logs and error rate. Confirm the Outbox worker is running and no
   duplicate or stuck event pattern is present. After the approved Cutover and
   backup verification, perform one controlled Staging-only upload smoke test
   using a harmless, uniquely named test asset and a test identity: verify the API
   upload response, confirm the file is written under the resolved persistent
   upload root, and read it back through the Staging API. The earlier read-only
   mapping/permission check is not a write test. Do not run this test against Live
   before Cutover approval, and do not use customer content. Preserve the test
   result and remove only that exact test object after acceptance, under a separate
   approved cleanup step. Keep the old checkout and rollback configuration
   available until acceptance is signed off.

## Rollback sequence

Trigger rollback if the API fails to start, Staging core-health checks fail, static
assets/uploads return errors, or payment Sandbox behavior deviates from the
documented expectations.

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

## Latest verified Staging evidence — 2026-12-28

A protected Staging-only backup was created on 2026-12-27 at 23:56:39 UTC from source commit `32d49efb9f7eb5a70523392ebd5175681800e66e`.

- Private location: `$HOME/persoona-staging-backups/persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389`. Backup directory permissions are `0700`; backup files and manifest are `0600`. The data archives remain on the Staging host and are not uploaded to GitHub Actions.
- PostgreSQL custom-format dump: non-empty and independently checked by `pg_restore --list`; 304 TOC entries. Database identity is the pinned `persoona_staging` target.
- Upload archives: Live 32 files and Candidate 30 files. Archive SHA-256 values match the private manifest. A subsequent read-only verifier extracted both archives into temporary directories under the private backup root and compared relative paths, sizes and SHA-256 values with their unchanged source trees. Both upload restore rehearsals passed; temporary directories were removed.
- Staging API systemd unit and effective Nginx configuration snapshots were captured successfully. No Staging service, Nginx configuration, live Staging database contents, or original upload source files were changed.
- Verification: backup creation [`52191236815`](https://github.com/amirmk837/Bag-shop/actions/runs/52191236815); upload archive SHA-256 and extraction rehearsal [`52191664274`](https://github.com/amirmk837/Bag-shop/actions/runs/52191664274); isolated PostgreSQL database restore rehearsal [`52193163799`](https://github.com/amirmk837/Bag-shop/actions/runs/52193163799).

**Database restore rehearsal: PASS.** The application role still lacks `CREATEDB`, so the dump was restored into a separate temporary PostgreSQL 16.16 cluster under the private backup directory, not into the live Staging database. The isolated cluster listened only on its private Unix socket (`listen_addresses=''`, host authentication rejected). Full `pg_restore` completed; the restored database contained 31 public tables and all 61 applied Prisma migrations. The temporary server shut down and its data directory was removed successfully. The live Staging database was accessed only inside a read-only transaction.

**Candidate upload mapping: PASS.** On 2026-12-28, the guarded Staging operation created the Candidate symlink to the existing Live Staging upload store. The original 30-file Candidate upload directory was preserved at `/var/www/persoona-staging-candidate/back-end/public/uploads-preserved/20261228T140058Z-5774a6/uploads`. The two Live-only files remained in place; Live and preserved Candidate content inventories were unchanged after mapping. The independent inspector confirmed a matching directory device/inode, Candidate symlink and `rwx`/read-write permissions. Evidence: [Staging runtime diagnostics run `52310308029`](https://github.com/amirmk837/Bag-shop/actions/runs/52310308029).

**Post-mapping verification: PASS.** A separate read-only run on 2026-12-28 re-checked the deployed Candidate checkout and persistent uploads after mapping. Candidate checkout SHA was `a13e4c5d7f957eec34911e552495717f5167a9fc`; the 13 application source/build fingerprints matched the triggering GitHub revision, and the mapped-worktree checker accepted only the expected uploads symlink, its preserved 30-file source and the generated Staging env file. The inspector independently confirmed Candidate symlink `yes`, matching Live/Candidate device+inode and `rwx`/read-write mount access. The protected backup verifier passed again and successfully extracted/compared the 32-file Live archive and 30-file preserved Candidate archive. Evidence: [read-only Staging verification run `52312220287`](https://github.com/amirmk837/Bag-shop/actions/runs/52312220287).

The remaining blockers are service activation and acceptance. The API still runs from `/var/www/persoona-staging/back-end`; the frontend vhost still points to `/var/www/persoona-staging/front-end/dist`. The exact Staging Nginx source file is `/etc/nginx/conf.d/persoona-staging.conf`, and the active unit is `/etc/systemd/system/persoona-staging-api.service`. The SSH identity can inspect Nginx with `nginx -T`, but has no permission to run `nginx -t`, reload Nginx or restart the Staging API unit. See [Staging admin enablement](STAGING_ADMIN_ENABLEMENT.md) for the narrow one-time administrator action. Candidate has not been activated and Sandbox payment smoke tests have not run.

## Acceptance record

Do not mark Staging complete until all evidence below is attached to the release record:

- [x] Read-only runtime, Nginx and persistent asset diagnostics reviewed.
- [x] Candidate application source/build fingerprints independently match the triggering GitHub revision; mapped-worktree check permits only the verified uploads symlink, preserved 30-file snapshot and generated Staging env file.
- [x] Old upload store preserved and Candidate `public/uploads` resolves to the approved persistent Live Staging store; the original Candidate 30-file tree is retained separately.
- [x] Staging DB dump restored successfully into an isolated PostgreSQL 16.16 test cluster; 31 public tables and all 61 applied migrations verified. The live Staging DB was read-only.
- [ ] Only Staging systemd/Nginx configuration changed; Production unchanged.
- [ ] Nginx config test and systemd service health passed.
- [ ] Staging core-health preflight completed successfully (frontend, backend and Products API HTTP 200 with valid responses).
- [ ] Product, category, upload, admin and payment Sandbox smoke tests passed.
- [ ] Rollback point retained and Staging owner accepted the result.

**Current decision: NOT READY.** Backup integrity, database restore rehearsal and Candidate upload mapping are verified. The Candidate API/frontend are not active on Staging, Nginx validation/reload permissions are unavailable, and payment Sandbox acceptance tests remain outstanding. This document does not authorize or instruct a Production cutover.
