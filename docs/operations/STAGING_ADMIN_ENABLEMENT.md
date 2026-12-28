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
