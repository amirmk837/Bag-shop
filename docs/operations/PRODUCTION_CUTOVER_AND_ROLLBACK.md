# Persoona Production cutover and rollback runbook

Last verified: 2027-01-01 (UTC)

## Release decision

**NOT READY for Production cutover or real sales.** This runbook defines the release gates; it does not authorize a deployment. No Production deployment, database migration, service restart, Nginx reload, account change, order write, or payment request has been performed as part of the current audit.

The Production runtime is on the exact immutable source commit:

- API service: `persoona-api.service`, active.
- API process working directory: `/var/www/persoona-release-657a7ad/back-end`.
- Git HEAD: `657a7ad95faf0d0cdc26d3b336db054b0a0ab277`.
- Nginx frontend root: `/var/www/persoona-release-657a7ad/front-end/dist`.
- Nginx `/api/` proxy is present.
- Read-only evidence: [Production host inspection #53137897716](https://github.com/amirmk837/Bag-shop/actions/runs/53137897716).

## Verified Production data and payment state

A protected database audit used the active API process's own database connection inside a PostgreSQL read-only transaction and ended with a successful rollback:

- Live `_prisma_migrations`: 57 rows; all 57 succeeded; zero pending, DB-only, checksum-mismatched, unfinished, or rolled-back rows.
- Production release source contains the same 57 migrations. The deployed release and live database are consistent with each other.
- Current `main` has 64 migration directories: seven newer directories than the deployed Production baseline.
- The seven newer directories are:
  - `20261111090000_add_product_specifications` (intentionally empty compatibility migration; the historical product-specification migration already owns the column).
  - `20261226190000_add_admin_notifications`.
  - `20261226203000_add_admin_notification_outbox`.
  - `20261227030000_add_payment_idempotency`.
  - `20261228180500_add_provider_confirmed_unpaid_audit_action`.
  - `20261229100000_add_checkout_payment_attempt`.
  - `20261229130000_add_bank_transfer_checkout_after_review`.
- The six non-empty SQL files were inspected. They add tables, nullable columns, indexes, foreign keys, and one enum value. No `DROP`, `TRUNCATE`, `DELETE FROM`, or `UPDATE ... SET` statement was found. This static review is not a substitute for the repository's additive-migration CI gate, a restored-database rehearsal, or production lock-duration analysis.
- The repository's `MIGRATION_SAFETY_GATE.md` pins the 57-file Production baseline and CI rejects edits/deletions of historical migrations and unsafe additions. Preserve this guard; never regenerate the manifest from an unverified deployment.

Payment state from read-only inspection:

- `ZARINPAL_SANDBOX=false`.
- `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`.
- Persisted provider/environment: `ZARINPAL` / `PRODUCTION`.
- Admin payment setting `isEnabled=false`.
- Merchant ID is present and encrypted; its plaintext value was never read or printed.
- Persisted callback path is `/api/payments/callback` and is currently preferred by the Production service over the incorrect environment fallback path `/`. Correct the fallback in a separately reviewed configuration change.
- `BankTransferAccount` contains zero rows (zero active and zero inactive).
- Payment configuration and migration checks were read-only and ended with `ROLLBACK=PASS`: [#53138445472](https://github.com/amirmk837/Bag-shop/actions/runs/53138445472), [#53138721751](https://github.com/amirmk837/Bag-shop/actions/runs/53138721751), [#53139332449](https://github.com/amirmk837/Bag-shop/actions/runs/53139332449).

## Public API state

The public Production probes from the Staging host reported:

- Homepage: HTTP 200.
- Products API: HTTP 200.
- Active shipping methods: HTTP 200.
- `GET /api/payments/availability`: HTTP 404 on the deployed old API.
- `GET /api/bank-transfers/accounts`: HTTP 200, but the sanitized response summary counted zero accounts.

PR [#95](https://github.com/amirmk837/Bag-shop/pull/95) is a Draft backport of the missing, side-effect-free payment-availability endpoint onto a branch based exactly on the deployed Production commit. Its scope is only to restore the public availability endpoint; it does not add the newer Checkout-attempt/order-after-review flow, the seven newer migrations, bank-transfer accounts, or live-payment authorization. It is not a real-sales release and has not been merged or deployed.

The mainline code has the broader checkout/payment routes and 64 migration directories. Use a single reviewed immutable mainline release for the eventual full rollout; do not combine the partial hotfix and full candidate into an unreviewed deployment.

## Production host capability blockers

The latest read-only capability audit is [#53139332449](https://github.com/amirmk837/Bag-shop/actions/runs/53139332449).

Available:
- `pg_dump`, `pg_restore`, and `psql` are installed.
- The deploy account can read and write the active release directories.
- A narrowly scoped `sudo nginx -t` rule is present.

Not ready:
- `/var/backups/persoona` and `/var/backups/persoona-production` do not exist.
- `/var/backups` is root-owned and not writable by `deploy`.
- No scoped Production API release-switch or API service restart sudo rule was detected.
- No Nginx reload rule was detected.
- No `pg_dump` or `pg_restore` sudo rule was detected.
- The Nginx configuration and systemd unit are root-owned and not readable/writable by `deploy`.
- The audit found no existing Production release helper path or cutover workflow in `main`.

Do not solve these gaps by granting blanket passwordless sudo, making `/etc/nginx` or `/etc/systemd/system` writable, or reusing the Staging release operations workflow for Production.

## Required server-side operator contract

Before creating or enabling a Production workflow, an administrator must install and verify a root-owned, non-writable-by-deploy helper with an explicit allowlist of operations. The deploy identity must not receive arbitrary shell or general systemctl privileges.

The helper should expose only fixed, validated subcommands equivalent to:

1. `preflight <full-release-sha>` — read-only identity, disk, process, origin, service, Nginx, database and migration-parity checks.
2. `backup <full-release-sha>` — create a private database and uploads/config backup plus a manifest.
3. `restore-rehearsal <backup-id>` — restore only into an isolated temporary PostgreSQL 16 instance and verify the manifest.
4. `migrate <full-release-sha> <backup-id>` — apply only the exact release's reviewed additive migrations after freshness and identity checks.
5. `activate-api <full-release-sha> <backup-id>` — snapshot the current API target, switch to the immutable candidate and restart/health-check the API.
6. `activate-web <full-release-sha> <backup-id>` — snapshot the current Web target, switch the frontend and verify public routes/assets.
7. `rollback-api <snapshot-id>` and `rollback-web <snapshot-id>` — restore only previously recorded release targets.

The helper must reject arbitrary paths, unrecognized SHAs, stale or cross-release backups, Production/Staging identity mismatches, missing checksums, unapproved operations and invalid state transitions. Every operation must emit a non-secret machine-readable result and retain an audit trail.

A protected backup destination must be provisioned by the administrator before any backup. It must be private (directory mode `0700`, files mode `0600`), capacity-checked, and inaccessible from the public web root. Keep database and upload snapshots together in a manifest bound to the exact release SHA and timestamp. Do not put backups under the served frontend or public uploads tree.

## Required GitHub release controls

Before enabling a workflow:

- Create a dedicated GitHub Environment named `production` with required human reviewers and deployment branch restrictions. Confirm that its rules actually block the job until approval; merely referencing an Environment does not create reviewer protection.
- Configure a dedicated pinned Production SSH identity and known-host fingerprint. Do not silently reuse Staging SSH secrets as Production credentials.
- Keep Production-only credentials in that Environment; do not expose database URLs, merchant credentials, encryption keys, or private keys to job output.
- Keep workflow permissions at `contents: read`; pin the full 40-character source SHA; validate operation-specific confirmation phrases; use `concurrency` to prohibit overlapping Production operations.
- Require exact-head Project Checks, CodeQL, migration-history/additive-SQL guard, PostgreSQL integration/concurrency tests, browser smoke and dependency audits before the release can be selected.
- Require an explicit owner approval for any database migration or API/Web activation. The backup and restore rehearsal must use the exact release SHA and be fresh.

## Controlled Production release sequence

1. **Select and review one immutable candidate.** Start from the reviewed mainline code, not a partial hotfix. Record the exact full SHA, migration manifest, build identifiers and application asset checksums.
2. **Preflight only.** Verify the live service CWD and commit, database identity, schema/migration parity, server time/disk, uploads path, Nginx vhost, API origin and all required permissions. Fail closed on any mismatch.
3. **Back up before changing anything.** Capture a protected PostgreSQL custom dump, uploads, current API/Web release targets and the minimum required runtime configuration metadata. Do not print secrets into logs.
4. **Restore-test the backup.** Restore the database dump into an isolated PostgreSQL 16 instance; validate schema, table counts, migration history/checksums and application-level invariants. Verify the uploads archive against its SHA-256 manifest. Do not restore into the live Production database.
5. **Rehearse migrations on the restored copy.** Run the exact release's Prisma validation and additive migration sequence on the isolated restore. Observe table/index lock behavior and verify post-migration checksums. No `prisma migrate reset` and no `prisma db push`.
6. **Apply additive migrations to Production only after approval.** Use the exact immutable release and a fresh verified backup. Capture before/after migration counts and checksums. Stop on drift, partial migration, unexpected database identity or lock timeout.
7. **Activate API first.** Keep the previous release intact. Switch the API using the privileged helper, restart through that helper, and verify local health plus the public API. A failed health check must restore the prior API target automatically or fail closed with the snapshot ID.
8. **Activate Web second.** Only after API health passes, switch the frontend and verify root, `/index.html`, products, shipping, checkout assets, payment availability, callback reachability and cache policy.
9. **Keep all real payments disabled during technical acceptance.** Verify the admin session can configure a Production bank-transfer account, review its customer receipt, approve/reject it, and that the order is created only after successful payment confirmation. Verify Zarinpal callback and provider verification with the approved test procedure before any live enablement.
10. **Enable live payment separately.** Only after explicit approval, confirmed merchant credentials, authoritative server egress-IP registration, exact callback validation, admin `isEnabled=true`, and a separate server-side live gate change. Then perform one explicitly authorized low-value end-to-end transaction and reconcile gateway reference, payment state, order state and inventory.

## Rollback policy

- Keep the previous immutable API and Web releases, switch snapshots, database backup and upload manifest until post-release acceptance is complete.
- If API activation or health checks fail, restore only the previous API target through the helper. If Web activation fails after API success, restore the previous Web target and then return the API to the prior target if compatibility requires it.
- The new schema changes are intended to be additive. Do not attempt an automatic destructive down-migration. The previous application must be verified as compatible with the additive schema before rollout.
- Restoring the live database from backup is a disaster-recovery action, not the default application rollback: it may discard orders or payments created after the backup. It requires a separate incident decision and data-reconciliation plan.
- Never run `migrate reset`, `db push`, manual table deletion, direct Nginx edits or unreviewed SQL on Production.

## Current completion gates

- [x] Exact Production code commit, service path and Nginx frontend root identified.
- [x] Production database migration history independently read; 57/57 successful with matching checksums and no unfinished rows.
- [x] Seven newer migration SQL files reviewed and found additive under static inspection; full restored-database rehearsal is still required.
- [x] Production payment and bank-account configuration inspected read-only.
- [x] Production host command, path and sudo capabilities inspected read-only.
- [ ] Provision protected Production backup destination.
- [ ] Install and verify the root-owned allowlisted Production release helper and only its scoped sudo rule.
- [ ] Configure and test a dedicated protected GitHub Production Environment and Production SSH identity.
- [ ] Complete the full Staging admin-session card-transfer acceptance (mocked browser tests alone are insufficient).
- [ ] Prepare exact mainline immutable Production candidate and verify all exact-head CI.
- [ ] Perform Production backup and isolated restore rehearsal.
- [ ] Apply exact additive migrations after approval.
- [ ] Activate and health-check API, then Web, with retained rollback snapshots.
- [ ] Configure/verify at least one real Production bank-transfer account if that method is offered.
- [ ] Obtain explicit authorization for live Zarinpal and perform separately approved live transaction acceptance.

**Until all mandatory gates are checked and separately approved, Production real-sale status remains NOT READY.**
