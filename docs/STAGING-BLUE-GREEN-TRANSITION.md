# Staging blue/green transition plan

**Status: design only — no host mutation is authorized by this document.**

## Why the current two-slot workflow is blocked

Read-only evidence collected on 2026-12-29 establishes this mixed serving state:

| Component | Current active path |
|---|---|
| Staging API process | `/var/www/persoona-staging-candidate/back-end` (PID 755101 at inspection time) |
| Nginx frontend document root | `/var/www/persoona-staging/front-end/dist` |
| Persistent public uploads | `/var/www/persoona-staging/back-end/public/uploads`; Candidate's `public/uploads` symlink intentionally maps here |
| Staging DB migration history | 62 applied, all checksums match, no pending/failed/unknown rows |

The existing refresh helpers deliberately implement the opposite slot orientation: Live API must remain on `/var/www/persoona-staging/back-end`, while the fixed Candidate checkout is inactive and can be rewritten. The migration runner also expects the active API on the Live backend and reads the exact migration inventory from the fixed Candidate path. Relaxing those checks to accept the current mixed state would allow mutation of a directory that is currently serving API traffic. **Do not weaken those guards.**

The frontend and backend slots are not a single atomic release today. Preflight can return HTTP 200 while the Candidate source differs from the intended GitHub source; it is only an endpoint availability check.

## Target layout

Use immutable, commit-addressed release directories rather than rewriting the currently serving Live or Candidate checkout:

- Release root: `/var/www/persoona-staging-releases/<full-commit-sha>/`
- API pointer: `/var/www/persoona-staging-api-current` → `<release>/back-end`
- Web pointer: `/var/www/persoona-staging-web-current` → `<release>/front-end/dist`
- Keep the existing persistent Staging uploads directory as the source of truth. Each release's `back-end/public/uploads` must be a validated symlink to that exact path; never copy, reset, or delete the shared upload directory during release preparation.
- Keep environment files, payment encryption keys, JWT secrets, and database credentials outside the release tree. Reuse the already validated Staging-only environment; do not copy secret values into GitHub, release archives, or logs.

Separate API and web pointers are intentional. The API can be switched and health-checked while the currently served frontend remains unchanged. The web pointer is switched only after the new API is healthy.

## Required release sequence

1. **Read-only identity preflight.** Confirm the Staging database host/name/role, active API PID and real CWD, current API/web pointers, Nginx document root, upload symlink target, source commit, available disk, and the 64-migration Candidate inventory. Reject Production paths and non-Staging origins.
2. **Prepare an inactive immutable release.** Transfer the exact full Git commit into a new release directory. Verify the complete source tree and lockfiles. Install only the dependencies required by the release. Build the frontend with the exact Staging public origins and `VITE_PAYMENT_FLOW_READY=true`; verify the build marker says Sandbox-ready and live payments are disabled. Prepare the uploads symlink without modifying its target.
3. **Prove rollback material.** Create a fresh Staging-only backup tied to the exact release commit. Verify every archive file and checksum. Run the existing isolated PostgreSQL 16 restore rehearsal with a private Unix socket, no TCP listener, and no CREATEDB grant to the application DB role. The pre-migration rehearsal must restore the exact 62-applied-migration Staging baseline (the release source contains 64 migrations) and prove the upload archive contents. A successful backup verification alone is not a restore rehearsal.
4. **Apply only the two pending migrations.** The current Staging baseline is 62/62. The release contains 64 migrations; the audit-enum migration `20261228180500_add_provider_confirmed_unpaid_audit_action` is already applied. Only `20261229100000_add_checkout_payment_attempt` and `20261229130000_add_bank_transfer_checkout_after_review` may be pending. Run `prisma migrate deploy` from the exact immutable release. Before/after history checks must be read-only and checksum-exact. The old active API PID/CWD must remain unchanged throughout migration. Never use `prisma db push`, `migrate reset`, destructive SQL, or a Production URL.
5. **Switch API only.** Atomically point the API pointer at the new release, restart only `persoona-staging-api`, and verify process real CWD, service identity, sandbox environment, health endpoint, products API, payment settings, and callback configuration. Keep the previous API release available for immediate rollback. Additive migrations remain in place on rollback; the previous application version must be verified compatible with those additive schema changes.
6. **Switch web only after API PASS.** Atomically point the web pointer at the same release. Run `nginx -t`, reload Nginx, and verify frontend build marker, static assets, API origin, and browser flows. If web validation fails, restore the previous web pointer and Nginx config without undoing a healthy API.
7. **Acceptance.** Use synthetic customer/admin accounts only. Test Zarinpal Sandbox request → redirect → callback → server Verify → order creation; and card transfer checkout → private receipt upload → admin approve/reject → order creation only after approval. Verify idempotency, exact stock movement, cart preservation before approval, private receipt access, mobile/desktop browser behavior, and payment reconciliation.
8. **Retain rollback.** Keep the previous immutable release, pointer targets, systemd unit snapshot, Nginx effective-config snapshot, and verified Staging backup until the release is explicitly accepted. Never delete the previous release as part of the cutover transaction.

## Required implementation changes before any operational marker

- Refactor backup and restore helpers to accept an explicit immutable release root and bind their manifests/evidence to its exact full commit SHA. They must continue to identify the Staging DB through independent host/role pins.
- Refactor the migration runner to take an explicit immutable release root; derive the 64 migration files, Prisma CLI, and `pg` client from that same root. Independently prove the currently active API path is one of the approved prior Staging releases and remains unchanged through migration.
- Add a dedicated release-preparation helper that creates a new, empty release directory only. It must not reset either current checkout or write through the persistent uploads symlink.
- Add an API-only pointer-switch helper with an exact allowlist of service name, API pointer path, Staging roots, and target SHA; snapshot the prior pointer and unit state and perform bounded health-checked rollback.
- Add a separate web-only pointer-switch helper with exact Nginx server-name/document-root checks, `nginx -t`, bounded reload, and rollback.
- Add host-isolated tests for path allowlists, symlink attacks, wrong active PID/CWD, wrong release SHA, DB identity mismatch, wrong pending migration inventory, rollback pointer restoration, and ordering (backup → restore rehearsal → migrate → API switch/health → web switch).
- Keep all runtime mutation markers disabled until the tests are green and the owner separately approves the specific Staging operation.

## Current release decision

**BLOCKED — design and code preparation only.** The database baseline itself is healthy, and the corrected migration guard expects 62 applied + 2 pending. However, the current fixed Live/Candidate scripts do not support the observed mixed API/web serving state. No refresh, backup, restore rehearsal, migration, systemd restart, Nginx reload, or Production operation is authorized or performed by this plan.


## Implementation status — 29 December 2026

**Completed in GitHub/CI:**

- Added a shared SHA-pinned release resolver. It validates the full commit SHA, exact release path, prepared marker, Staging database identity, Sandbox frontend marker, read-only file tree, and the one permitted persistent uploads symlink.
- Added inactive release preparation from an exact Git bundle. It installs backend/frontend dependencies, generates Prisma Client, builds the frontend with Staging-only origins and Sandbox checkout flags, validates the persistent uploads directory identity, writes release metadata, and seals the release tree read-only.
- Refactored backup, backup verification, restore rehearsal/evidence, and migration helpers to consume the same release SHA. The migration runner uses the release's Prisma CLI and migration inventory and requires the active API PID/CWD to remain unchanged.
- Added independent API and Web pointer-switch helpers. API switching snapshots the previous systemd/process/pointer identity, uses a fixed systemd current pointer, validates Sandbox environment before and after restart, checks API health, and supports automatic/explicit rollback. Web switching requires the API to be on the exact same SHA, snapshots the prior Nginx config/pointer, validates the effective config and `nginx -t`, reloads Nginx, verifies served content, and supports rollback.
- Added a restricted root installer for the two switch wrappers. It is pinned to the exact deploy-owned release worktree, verifies each installed helper against the reviewed Git blob, creates the deploy-owned release root, and validates a narrowly scoped sudoers fragment with `visudo`. Its separate `update-api-helper` mode can atomically replace only the root-owned API helper and shared context module after checking the existing wrapper/sudoers package; neither install nor update restarts services, reloads Nginx, changes pointers or touches the database.
- Retired legacy fixed-slot Staging operation markers before any remote SCP/SSH work.
- Added an owner-only, `workflow_dispatch`-only `staging-release-prepare.yml`. After the stacked PRs are merged to `main`, the repository owner must enter the exact `PREPARE-STAGING-RELEASE` confirmation to transfer a full-SHA Git bundle and build/seal an inactive immutable Staging release under `/var/www/persoona-staging-releases/<sha>`. It uses only the `deploy` identity and the Staging Sandbox build flags; it performs no backup, restore, migration, pointer switch, systemd restart, Nginx reload, or Production operation. Static tests verify the confirmation, SSH host pin, source SHA, Sandbox settings and no-activation boundary.

**Latest code validation:** Project Checks run `52596399303` passed (backend, frontend, browser smoke and Staging host-isolation). CodeQL run `52596399379` passed. Admin notification outbox checks run `52586535211` passed for the backend changes covered by that workflow. The tested PR head was `95ec5abc89305187e92137b8bdcd5b6fe0215a4e`.

**Still required before any live Staging operation:**

- Install the reviewed helper package on the Staging host through a privileged, separately approved maintenance action; verify file ownership, the sudoers rules and the installed helper hashes. The installer has not been run.
- After the preparation workflow is available on `main`, run it once with explicit owner confirmation and verify the resulting immutable release marker, SHA, build assets and persistent Staging uploads mapping. The workflow is not dispatched automatically.
- Complete an actual host-specific preflight and failure-injection review of the installed systemd/Nginx paths. The current CI covers unit/static fixtures; it does not prove that the real host's effective unit, Nginx configuration, permissions, free space and PostgreSQL restore tools match the fixtures.
- Create a fresh Staging backup, verify all artifacts, perform the isolated PostgreSQL 16 restore rehearsal, then apply only the two reviewed additive migrations after separate explicit authorization.
- Switch API and Web in sequence on Staging, run full Zarinpal Sandbox and admin-approved card-transfer acceptance, and validate customer/admin, inventory, cart, receipt privacy and mobile/desktop flows.
- Only after Staging acceptance and a separate explicit decision should live-payment enablement and Production operations be considered.

No release has been prepared on the host. No installer, backup, restore rehearsal, migration, pointer change, service restart, Nginx reload, or Production operation has been run. The observed mixed Staging API/Web topology remains unchanged; Production remains untouched.



## Automated Staging operation workflow — 30 December 2026

**Implemented in GitHub/CI; not yet executed on the Staging host.**

The owner-only, manual workflow `.github/workflows/staging-release-operations.yml` now connects the release-aware helpers into one guarded operation per run. It is restricted to the repository owner on `main`, uses the pinned `deploy` SSH identity and independent Staging database host/role pins, and has no Production target.

The operation order is:

1. **Prepare the release.** Run `Prepare immutable Staging release` from Actions on `main`, entering `PREPARE-STAGING-RELEASE`. Record the exact `STAGING_RELEASE_SHA` reported by the successful run. This only builds and seals the inactive release.
2. **Install or update the root switch helpers.** A server administrator must run the installer as root from that exact immutable release. First installation uses:
   ```bash
   bash /var/www/persoona-staging-releases/<RELEASE_SHA>/.github/scripts/install-staging-release-tools-root.sh /var/www/persoona-staging-releases/<RELEASE_SHA> <RELEASE_SHA>
   ```
   For a reviewed API-helper-only update when the root package is already installed, use the explicit third argument:
   ```bash
   bash /var/www/persoona-staging-releases/<RELEASE_SHA>/.github/scripts/install-staging-release-tools-root.sh /var/www/persoona-staging-releases/<RELEASE_SHA> <RELEASE_SHA> update-api-helper
   ```
   The update mode verifies the exact immutable Git source, existing root-owned helper package, wrapper and sudoers integrity, validates the updated Node helper, and atomically replaces only the API switch helper while retaining a rollback copy for the transaction. The shared release context, wrappers, Web helper and sudoers remain unchanged. It does not restart services, switch pointers, reload Nginx, or touch the database. The non-root `deploy` account cannot perform this privileged step by itself.
3. **Optional initial backup/restore rehearsal.** Select `backup-restore` with confirmation `PREPARE-STAGING-BACKUP-RESTORE`. It creates a private Staging-only backup, verifies archive hashes and upload archives, restores the database into an isolated PostgreSQL 16 cluster using a private Unix socket, and verifies the restored migration names/checksums against the exact 64-migration immutable release. Only two database states are accepted: the exact 62-migration pre-migration baseline with the two reviewed migrations pending, or the exact checksum-matched 64/64 already-migrated state. It does not write to the live Staging database.
4. **Apply or revalidate migrations.** Select `migrate` with confirmation `APPLY-STAGING-ADDITIVE-MIGRATIONS`. This operation always creates a **new fresh Staging backup and isolated restore rehearsal in the same run**. It then independently checks the live database's full migration names/checksums and audit enum using a read-only transaction. If the live database is exactly 62/64 with only the two approved migrations pending, it runs `prisma migrate deploy`; if it is already exactly 64/64 with no pending, failed, duplicate, unknown or checksum-mismatched rows, it skips Prisma entirely and records a new release-SHA-bound verification marker. Partial or unexpected migration states are rejected. The active API PID/CWD must remain unchanged. The run returns the fresh backup directory name for the following operations.
5. **Activate API.** Select `activate-api` with confirmation `ACTIVATE-STAGING-API`, the same release SHA, and the backup directory returned by `migrate`. The workflow requires private restore evidence plus a recent successful 64/64 migration marker, then invokes only the installed Staging API wrapper. Record the API snapshot ID returned by the run.
6. **Activate Web.** Only after API activation passes, select `activate-web` with confirmation `ACTIVATE-STAGING-WEB`, the same release SHA and backup directory. The Web helper independently verifies that API is already on that exact SHA before it changes the Web pointer or reloads Nginx. Record its Web snapshot ID.
7. **Rollback if required.** Select `rollback-api` or `rollback-web` with the matching confirmation phrase and the exact snapshot ID returned by that component's activation. API and Web rollback remain separate.

The confirmation phrases are operation-specific: `PREPARE-STAGING-BACKUP-RESTORE`, `APPLY-STAGING-ADDITIVE-MIGRATIONS`, `ACTIVATE-STAGING-API`, `ACTIVATE-STAGING-WEB`, `ROLLBACK-STAGING-API` and `ROLLBACK-STAGING-WEB`. Do not reuse a backup from another release SHA. The migration phase takes its own fresh backup because the migration helper rejects stale backups older than 20 minutes.

The root installer grants one additional narrowly scoped read-only permission: `deploy` may run exactly `sudo -n /usr/sbin/nginx -T` so the backup can capture and verify the effective Staging Nginx configuration. It does **not** grant `nginx -t`, Nginx reload, arbitrary Nginx arguments, service restart, or shell access. API/Web pointer changes remain available only through the two exact, SHA-validating switch wrappers.

**Safety and current state:** CI verifies the workflow's owner/main gate, SSH host fingerprint, exact operation confirmations, 62-migration restore baseline, 64-migration release inventory, operation ordering, Staging-only paths and separate API/Web rollback commands. These are static/CI checks only. The Workflow has not been dispatched; the immutable release has not been prepared on the host; the root installer has not run; and no real backup, restore rehearsal, migration, pointer switch, systemd restart, Nginx reload, Sandbox payment or Production action has occurred. The current Staging frontend still reports source SHA `a024a9283808f09a8b2f58b1c09dc51d437cafb6`, not the current `main` commit, so the exact-source Staging preflight correctly remains blocked until the new release is prepared and activated.


## Incident finding — 30 December 2026

The first immutable API activation failed, but read-only recovery diagnostics confirmed the Candidate API remained active and both the root and products endpoints returned HTTP 200. The service's effective unit is `Type=simple` (no explicit readiness notification), and `systemd` marks it active as soon as the Node process is spawned. The API switch helper previously ran its HTTP health check immediately after validating process identity, with no readiness retry. At the failed switch, the new process was stopped about 708 ms after systemd started it; the restored Candidate process logged its listening message about 1.03 seconds after its start. This timing is consistent with an HTTP-readiness race: the process was active but the API listener was not yet ready. The same immediate-health-check race also existed in automatic and explicit rollback paths.

The repository fix now polls both root and products HTTP checks for up to 30 attempts at one-second intervals after verifying the exact process identity. Automatic rollback and explicit rollback use the same readiness wait. The privileged update mode replaces only the API helper file; the shared release-context module has not changed. If the API never becomes ready, the helper reports the last health-check failure and retains the snapshot. Regression tests cover delayed readiness, startup timeout with successful restoration, and delayed readiness during explicit rollback.

**Important deployment boundary:** changing the GitHub helper source does not update the already installed root-owned copy under `/usr/local/libexec/persoona-staging-release`. After the fix is merged and a fresh immutable Staging release is prepared, a server administrator must run the reviewed `update-api-helper` installer mode against that exact release. Only after the update reports `STAGING_RELEASE_TOOLS_UPDATE=PASS` should a separate API activation be considered. Do not reuse the failed snapshot as a rollback request, and do not activate Web before the API passes.
