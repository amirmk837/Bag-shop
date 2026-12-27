# Staging runtime diagnostics

Use this procedure when the public Staging sitemap returns Production URLs or
when the Staging preflight fails its origin check.

The helper is read-only. It inspects Git metadata, the Staging systemd process, and
only an explicit allowlist of non-secret process environment values. It never reads
or prints `DATABASE_URL`, JWT secrets, payment encryption keys, API tokens, or
other unlisted environment variables. It does not edit files, run migrations,
restart services, or send payment requests.

## Run on the Staging host

The default paths match the current Staging layout:

- Checkout: `/var/www/persoona-staging`
- API service: `persoona-staging-api`

From the repository checkout:

```sh
cd /var/www/persoona-staging
bash .github/scripts/inspect-staging-runtime.sh
```

The process environment under `/proc` may only be readable by the service owner
or root. If the helper explicitly reports a permissions error, rerun only that
read-only helper with sudo:

```sh
sudo STAGING_APP_DIR=/var/www/persoona-staging \
  STAGING_API_SERVICE=persoona-staging-api \
  bash .github/scripts/inspect-staging-runtime.sh
```

Do not use `systemctl show -p Environment`, `printenv`, `env`, or dump the
systemd EnvironmentFile: those can expose credentials and encryption material.

## Expected Staging process values

The helper checks the actual main process environment, not a shell's current
environment or a possibly stale EnvironmentFile:

| Variable | Required value |
| --- | --- |
| `NODE_ENV` | `production` |
| `STAGING_ENVIRONMENT` | `true` |
| `PORT` | `5001` |
| `FRONTEND_URL` | `https://staging.persoona.ir` |
| `FRONTEND_ORIGINS` | `https://staging.persoona.ir` |
| `ZARINPAL_SANDBOX` | `true` |
| `ZARINPAL_LIVE_PAYMENTS_ALLOWED` | `false` |
| `PAYMENT_CALLBACK_URL` | `https://staging-api.persoona.ir/api/payments/callback` |

The script also reports the Staging checkout SHA/branch/dirty state, the systemd
main PID and unit path, the process working directory, and executable path. It
does not print the unit's Environment or ExecStart values. On a mismatch it reports only that the value differs or is unset; it never echoes arbitrary runtime values.

## Interpret the result

1. **Wrong or missing environment value:** the running process is not configured
   as the isolated Staging service expects. Do not run payment acceptance tests.
   Correcting a runtime setting is a separate, explicitly approved operations
   action; this diagnostic does not change it.
2. **`STAGING_ENVIRONMENT` is false/unset or `NODE_ENV` is not `production`:**
   the strict Staging startup guards are not active for that process. Treat this
   as a release blocker; do not bypass the guard.
3. **Dirty checkout or process working directory outside the Staging checkout:**
   the Git SHA alone is not reliable evidence of the running application source.
   Reconcile the service's deployment source before claiming that the Candidate
   is deployed.
   The Candidate now also refuses to start in production mode on port `5001` unless
   `STAGING_ENVIRONMENT=true`. Therefore, an active process showing port `5001`
   with that flag false or unset cannot have started successfully from this guarded
   Candidate; treat it as an older build or a different executable until reconciled.
4. **All values match but the sitemap still emits `https://persoona.ir`:**
   check the service's deployment record and whether the process was started from
   the expected Candidate checkout. A Git SHA describes the checkout, not a
   cryptographic measurement of JavaScript already loaded in Node memory. Do not
   infer a successful deployment from a matching branch name alone.

After the metadata checks, the public sitemap can be inspected without changing
server state:

```sh
curl --fail --silent --show-error \
  https://staging-api.persoona.ir/api/seo/sitemap.xml \
  | grep -o '<loc>[^<]*</loc>' | head -n 20
```

Product and category `<loc>` URLs must use `https://staging.persoona.ir`.
Then rerun the GitHub Actions **Staging preflight** workflow. A successful HTTP
200 response by itself is not sufficient; its product/category origin and
prerender canonical checks must also pass.

## Safety boundary

This runbook is diagnostic only. It does not authorize Staging deployment,
service restart, environment-file edits, database access, migrations, live
payment actions, or any Production operation. Preserve the output locally and
share only the helper's output; never attach an EnvironmentFile or secret dump.
