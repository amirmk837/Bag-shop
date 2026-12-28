# Persoona Staging admin enablement

**Scope: Staging only.** This procedure does not authorize or modify Production.

## Verified current state

- Candidate checkout: `/var/www/persoona-staging-candidate`
- Candidate backend working directory: `/var/www/persoona-staging-candidate/back-end`
- Candidate frontend build: `/var/www/persoona-staging-candidate/front-end/dist`
- Live Staging checkout: `/var/www/persoona-staging`
- Current API service: `persoona-staging-api.service`
- Current unit file: `/etc/systemd/system/persoona-staging-api.service`
- Current API process CWD: `/var/www/persoona-staging/back-end`
- Nginx file containing the Staging vhosts: `/etc/nginx/conf.d/persoona-staging.conf`
- Exact frontend vhost: `server_name staging.persoona.ir;`
- Current frontend root: `/var/www/persoona-staging/front-end/dist`
- Target frontend root: `/var/www/persoona-staging-candidate/front-end/dist`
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

## Required one-time administrator action

The current SSH identity has no permission for the final service/configuration cutover. The audit found:

- `sudo /usr/sbin/nginx -T`: allowed (read-only).
- `nginx -t`: not allowed.
- Nginx reload: not allowed.
- Restart of `persoona-staging-api.service`: not allowed.
- Unrestricted passwordless sudo: not allowed and not requested.

Have the server administrator provide one root-owned, non-writable-to-`deploy` wrapper dedicated to this Staging cutover, for example `/usr/local/sbin/persoona-staging-cutover`, and allow only that exact wrapper for the `deploy` account. Do not grant blanket `NOPASSWD: ALL`, general shell access as root, or unrestricted `systemctl`/Nginx editing.

The wrapper must have fixed paths and no caller-supplied arbitrary file paths or commands. It should perform only the following Staging operations:

1. Verify the protected backup and `database-restore-rehearsal.json` evidence; verify the Candidate upload symlink and preserved upload snapshot.
2. Save root-owned rollback copies of `/etc/systemd/system/persoona-staging-api.service`, any existing drop-ins, and `/etc/nginx/conf.d/persoona-staging.conf` under a private Staging rollback directory.
3. Set only the `persoona-staging-api.service` WorkingDirectory to `/var/www/persoona-staging-candidate/back-end` using a systemd drop-in. Do not change its user, environment file, port, or other service settings.
4. Change only the `root` directive inside the `server_name staging.persoona.ir;` TLS vhost in `/etc/nginx/conf.d/persoona-staging.conf` to `/var/www/persoona-staging-candidate/front-end/dist`. Preserve the API vhost, TLS settings, ACME challenge handling, SPA routing and all other directives.
5. Run `nginx -t`; abort and restore the exact prior Nginx file if it fails.
6. Run `systemctl daemon-reload`, restart only `persoona-staging-api.service`, and verify its process CWD is the Candidate backend. Reload Nginx only after the Nginx test passes.
7. Perform Staging-only core health checks. If any check fails, restore the saved Staging Nginx file and systemd drop-in, test Nginx, reload Nginx, and restart only the Staging API service back on the old checkout.
8. Keep the rollback copies, Candidate checkout, preserved uploads and database backup until acceptance is signed off.

The wrapper should reject any invocation that targets `persoona-api`, `/var/www/persoona`, the Production database, or Production Nginx vhosts. It should print only pass/fail states and must never print environment secrets or database credentials.

## Acceptance after the administrator action

Run the protected Staging diagnostics and core preflight again. Confirm the API CWD and frontend root both point to Candidate, the service is active, the existing uploads remain readable/writable, and customer/admin smoke tests pass. Then execute the documented Zarinpal Sandbox StartPay, redirect, callback and server-side Verify test cases. Do not enable Production live payments as part of this Staging operation.

A Staging service restart may cause a brief Staging-only interruption. Production is not to be restarted or edited.
