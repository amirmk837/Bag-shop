# Persoona Staging admin enablement

**Scope: Staging only.** This procedure does not authorize or modify Production.

## Verified current state

- Candidate checkout: `/var/www/persoona-staging-candidate`
- Verified Candidate source SHA: `c700625f4f9eb380d8e45220654ca9921540b726` (all 13 application fingerprints and Staging runtime diagnostics passed).
- Candidate backend working directory: `/var/www/persoona-staging-candidate/back-end`
- Candidate frontend build: `/var/www/persoona-staging-candidate/front-end/dist`
- Live Staging checkout: `/var/www/persoona-staging`
- Current API service: `persoona-staging-api.service`
- Current unit file: `/etc/systemd/system/persoona-staging-api.service`
- Current API process CWD: `/var/www/persoona-staging/back-end`
- Nginx file containing the Staging vhosts: `/etc/nginx/conf.d/persoona-staging.conf`
- Exact frontend vhost: `server_name staging.persoona.ir;`
- Current frontend root: `/var/www/persoona-staging/front-end/dist`
- Candidate build is atomically staged into the existing frontend document-root path `/var/www/persoona-staging/front-end/dist`; the Nginx root directive remains unchanged.
- Static rollback sibling: `/var/www/persoona-staging/front-end/.persoona-candidate-dist-next` (holds the old complete `dist` tree after activation).
- Candidate `back-end/public/uploads` is already linked to the existing Live Staging upload store. The original 30-file Candidate upload tree is preserved at `/var/www/persoona-staging-candidate/back-end/public/uploads-preserved/20261228T140058Z-5774a6/uploads`.
- Backup integrity, file restore rehearsal and isolated PostgreSQL 16.16 restore rehearsal passed. Candidate source fingerprints and mapped-worktree inspection also pass.

## Candidate frontend readiness — verified 2026-12-28

The inactive Candidate frontend has now been refreshed successfully by the exact Staging-only marker operation from commit `a024a9283808f09a8b2f58b1c09dc51d437cafb6`.

- Evidence: [Staging runtime diagnostics run 52320193847](https://github.com/amirmk837/Bag-shop/actions/runs/52320193847).
- Candidate Vite configuration matches the exact GitHub blob for the approved branch revision.
- Staging frontend build completed successfully with 278 modules transformed and 68 emitted asset files.
- The build metadata records the Staging API origin, Staging site origin, `paymentFlowReady=true`, and `serverLivePaymentsAllowed=false`.
- Candidate's original dist and prior Vite config were archived under the private rollback location `$HOME/persoona-staging-candidate-build-backups/20261228T145641Z-647647` (directories 0700; files 0600).
- The mapped-worktree inspection accepted only the exact SHA-pinned Vite config overlay, the existing uploads symlink/preserved tree, and the optional generated Staging env file.
- The operation did not restart the API, reload Nginx, write to the database, alter Live Staging uploads, or touch Production.

This is a Candidate-only frontend preparation. The API process still runs from `/var/www/persoona-staging/back-end`, and Nginx still serves `/var/www/persoona-staging/front-end/dist`. The updated Checkout is not yet exposed at `staging.persoona.ir`, and no payment Sandbox round-trip has been executed.

## Latest Candidate source synchronization — verified 2026-12-28

The inactive Candidate source checkout now matches
`c700625f4f9eb380d8e45220654ca9921540b726`. The complete source synchronization
and subsequent read-only diagnostics passed in
[run 52367924297](https://github.com/amirmk837/Bag-shop/actions/runs/52367924297).
All 13 application fingerprints, the 30-file preserved upload snapshot and
Live-Staging upload symlink, Nginx vhosts, asset roots, Staging DB identity and
all 62 migration checksums were verified. The exact-head Project, preflight,
CodeQL, PR Project and Admin Outbox checks also passed.

The Staging API process still runs from
`/var/www/persoona-staging/back-end`; Nginx still serves
`/var/www/persoona-staging/front-end/dist`. Candidate is not active. The
root-owned cutover wrapper is now pinned to the verified Candidate SHA and Vite
blob SHA. It has not been installed or executed. The 62/62 Staging migration
and isolated PostgreSQL 16 restore rehearsal are complete; no Staging API
restart or Nginx reload has occurred.

## Required one-time administrator action

The current SSH identity has no permission for the final service/configuration cutover. A fixed-path, no-argument implementation is now included in the repository:

- `.github/scripts/persoona-staging-cutover-root.sh` — root-owned wrapper; permits only the dedicated `deploy` caller.
- `.github/scripts/nginx-staging-root.py` — read-only parser that confirms the exact Staging TLS vhost still points to the fixed Live Staging document-root.
- `.github/scripts/staging-frontend-swap-root.py` — builds a merged static tree and atomically exchanges the contents at that existing document-root path, retaining the previous build for rollback; it fails closed if `renameat2(RENAME_EXCHANGE)` is unavailable or a cached asset path conflicts.
- `.github/scripts/verify-staging-backup.mjs` — full protected backup checksum/upload restore verifier, executed as `deploy`.
- `.github/scripts/verify-staging-restore-evidence.mjs` — validates the private PostgreSQL 16 isolated-restore record and all 62 migrations.
- `.github/scripts/private-file-io.mjs` — shared descriptor-based private-file reader/checksum/writer; install beside the evidence verifier.

Install from a trusted checkout of this branch, not from an old Candidate worktree:

```sh
sudo install -d -o root -g root -m 0755 /usr/local/libexec/persoona-staging
sudo install -o root -g root -m 0644 .github/scripts/verify-staging-backup.mjs /usr/local/libexec/persoona-staging/verify-staging-backup.mjs
sudo install -o root -g root -m 0644 .github/scripts/verify-staging-restore-evidence.mjs /usr/local/libexec/persoona-staging/verify-staging-restore-evidence.mjs
sudo install -o root -g root -m 0644 .github/scripts/private-file-io.mjs /usr/local/libexec/persoona-staging/private-file-io.mjs
sudo install -o root -g root -m 0755 .github/scripts/nginx-staging-root.py /usr/local/libexec/persoona-staging/nginx-staging-root.py
sudo install -o root -g root -m 0755 .github/scripts/staging-frontend-swap-root.py /usr/local/libexec/persoona-staging/staging-frontend-swap-root.py
sudo install -o root -g root -m 0755 .github/scripts/persoona-staging-cutover-root.sh /usr/local/sbin/persoona-staging-cutover
sudo chown root:root /usr/local/libexec/persoona-staging /usr/local/sbin/persoona-staging-cutover
sudo chmod 0755 /usr/local/libexec/persoona-staging /usr/local/sbin/persoona-staging-cutover
```

Add only this no-argument sudoers rule using `visudo`:

```sudoers
deploy ALL=(root) NOPASSWD: /usr/local/sbin/persoona-staging-cutover ""
```

Validate with `sudo visudo -cf /etc/sudoers.d/persoona-staging-cutover`. Do not grant blanket `NOPASSWD: ALL`, general root shell access, or unrestricted `systemctl`/Nginx editing.

**Nginx boundary:** the replacement does not edit `persoona-staging.conf`, does not run `nginx -t`, and does not reload or restart Nginx. The fixed document-root directive remains `/var/www/persoona-staging/front-end/dist`. A merged Candidate build is prepared beside that directory and atomically exchanged with it using Linux `renameat2(RENAME_EXCHANGE)`. The previous complete frontend tree remains at `/var/www/persoona-staging/front-end/.persoona-candidate-dist-next` for rollback. Old hashed assets are retained in the merged build for already-open customer tabs; a conflicting hashed asset path causes the cutover to stop before activation.

The wrapper verifies the backup and restore evidence, saves root-only API/systemd rollback copies, restarts only the Staging API, atomically switches the static contents at the existing document-root path, and performs loopback/TLS health checks. It fails closed if atomic directory exchange is unsupported. On failure it restores the old frontend tree and Staging API working directory without an Nginx reload.

The current audit found:

- `sudo /usr/sbin/nginx -T`: allowed (read-only).
- `nginx -t` and Nginx reload are no longer required by this Staging-only path.
- Restart of `persoona-staging-api.service`: not allowed to the current SSH identity; it is performed only by the restricted root wrapper.
- Unrestricted passwordless sudo: not allowed and not requested.

Have the server administrator provide one root-owned, non-writable-to-`deploy` wrapper dedicated to this Staging cutover, for example `/usr/local/sbin/persoona-staging-cutover`, and allow only that exact wrapper for the `deploy` account. Do not grant blanket `NOPASSWD: ALL`, general shell access as root, or unrestricted `systemctl`/Nginx editing.

The wrapper has fixed paths and no caller-supplied arbitrary file paths or commands. It performs only the following Staging operations:

1. Verify the protected backup and `database-restore-rehearsal.json` evidence; verify the Candidate upload symlink and preserved Candidate upload snapshot.
2. Save root-owned rollback copies of the Staging systemd unit and any existing Staging drop-ins.
3. Inspect the active Nginx configuration read-only and confirm the exact Staging vhost still points to `/var/www/persoona-staging/front-end/dist`.
4. Prepare a merged copy of the current Staging frontend with Candidate assets. Preserve old hashed assets for browser tabs that may still reference them; refuse conflicting non-entry asset paths, symbolic links, hard links and special files.
5. Atomically exchange the existing `dist` directory with the prepared tree using Linux `renameat2(RENAME_EXCHANGE)`. Nginx continues using the same root path; no configuration test, edit, reload or restart is performed.
6. Set only the `persoona-staging-api.service` WorkingDirectory to `/var/www/persoona-staging-candidate/back-end` through a systemd drop-in; preserve the service user, EnvironmentFile, port, environment and all other settings. Restart only this Staging API.
7. Perform Staging-only loopback/TLS health checks. If any check fails, atomically restore the original frontend directory and the original Staging systemd drop-in state, then restart only the old Staging API checkout.
8. Keep the old frontend tree, Candidate checkout, preserved uploads and database backup until acceptance is signed off.

The wrapper rejects Production targets, especially `persoona-api`, `/var/www/persoona`, Production database identifiers and Production virtual hosts. It prints only pass/fail states and never prints environment secrets or database credentials.

## Acceptance after the administrator action

After installation, run exactly `sudo /usr/local/sbin/persoona-staging-cutover` as `deploy`. The wrapper takes no arguments. A single Staging API restart may briefly interrupt Staging requests. The static frontend directory switch is atomic and does not reload Nginx.

Then rerun the protected Staging diagnostics and core preflight. Confirm the API CWD points to Candidate, Nginx still uses the fixed document-root path `/var/www/persoona-staging/front-end/dist`, the index served from that path matches the Candidate build SHA-256, the service is active, the existing uploads remain readable/writable, and customer/admin smoke tests pass. Then execute the documented Zarinpal Sandbox StartPay, redirect, callback and server-side Verify test cases. Do not enable Production live payments as part of this Staging operation.

A Staging service restart may cause a brief Staging-only API interruption. Nginx is not reloaded; Production is not restarted or edited.
