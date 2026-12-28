# Staging runtime diagnostics

Use this procedure when the public Staging sitemap returns Production URLs or
when the Staging preflight fails its origin check.

The normal diagnostic helper is read-only. It inspects Git metadata, the Staging
systemd process, an explicit allowlist of non-secret process environment values,
and narrowly filtered Nginx directives for the Staging API virtual host. The
GitHub Actions workflow also has one exact-marker, Candidate-only frontend refresh
operation; that operation is described below and is not part of an ordinary
read-only diagnostic run. It never prints `DATABASE_URL`,
JWT secrets, payment encryption keys, API tokens, arbitrary environment values,
raw Nginx configuration, upstream targets, or unrelated virtual-host blocks. It
does not edit files, run migrations, restart services, or send payment requests.

## Run on the Staging host

The default paths match the current Staging layout:

- Checkout: `/var/www/persoona-staging`
- API service: `persoona-staging-api`

From the existing Candidate Worktree, you can run the latest diagnostic scripts from a temporary directory. This fetches Git objects and extracts only the read-only helpers; it does not change the Candidate working tree, old checkout, service, Nginx config, or uploads:

```sh
cd /var/www/persoona-staging-candidate
git fetch --no-tags origin feature/persoona-completion-pass
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git archive origin/feature/persoona-completion-pass \
  .github/scripts/inspect-staging-runtime.sh \
  .github/scripts/inspect-staging-nginx-sitemap.sh \
  .github/scripts/inspect-staging-data.sh \
  .github/scripts/inspect-staging-upload-mapping.sh | tar -x -C "$tmp"
STAGING_APP_DIR=/var/www/persoona-staging-candidate \
STAGING_API_SERVICE=persoona-staging-api \
STAGING_EXPECT_PROCESS_CWD_INSIDE=false \
STAGING_LIVE_ROOT=/var/www/persoona-staging \
STAGING_CANDIDATE_ROOT=/var/www/persoona-staging-candidate \
  bash "$tmp/.github/scripts/inspect-staging-runtime.sh"
```

In this Candidate-comparison mode, the active service being outside the Candidate Worktree is expected and is reported as information rather than treated as a failed deployment check. The helper still checks the service's allowlisted runtime settings and reports the separate live/Candidate asset footprints. Do not remove the `STAGING_EXPECT_PROCESS_CWD_INSIDE=false` setting when checking the original live checkout; the default `true` is the safer behavior for a normal live-checkout diagnosis.

From the repository checkout:

```sh
cd /var/www/persoona-staging
bash .github/scripts/inspect-staging-runtime.sh

# The combined runtime helper also runs this Nginx-only inspection.
# To inspect that component separately:
bash .github/scripts/inspect-staging-nginx-sitemap.sh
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

The runtime helper also invokes `.github/scripts/inspect-staging-nginx-sitemap.sh`.
That component runs `nginx -T` read-only but filters its output before display. It
prints only HTTP-level cache/header directives and allowlisted `listen`,
`server_name`, `location`, `root`, `alias`, `try_files`, `index`, cache and
relevant response-header directives from the exact Staging API and Staging
frontend server blocks (`staging-api.persoona.ir` and `staging.persoona.ir`).
It does not print raw configuration,
API upstream addresses, credentials, unrelated virtual hosts or arbitrary
directives. For a matching API server block it reports that a `proxy_pass`
directive exists, but redacts its target. For the frontend server block it
reports the effective `root` and relevant routing directives. Do not expect
an upload `alias` in the frontend virtual host: the frontend normalizes
`/uploads/...` image URLs to `VITE_API_URL`'s origin, and the API process
serves them through `express.static("public/uploads")` relative to its
WorkingDirectory. The API virtual host therefore needs to proxy `/uploads/`
requests to the Staging API process as well as API routes. Verify the actual
upstream target through an authorized operator review; the diagnostic
intentionally redacts that address. If Nginx configuration inspection is denied,
run the diagnostic helper with sudo as shown above; no Nginx reload or
configuration write is performed.

The runtime helper also invokes `.github/scripts/inspect-staging-data.sh` to
compare the live and Candidate upload trees. It reports each root's resolved
target, apparent byte size, regular-file count and whether the frontend
`index.html` is present. For the four application upload areas (`products`,
`banners`, `site` and `footer-trust`), it builds NUL-safe relative-path manifests
and compares SHA-256 content hashes for every shared regular file. It reports
only aggregate counts: Live-only paths, Candidate-only paths, content mismatches
and symlink counts. It never prints filenames, hashes or file contents and does
not follow symlinked files. A Candidate subset result means every Candidate
file exists unchanged in Live; it does not by itself prove the application paths
use the same storage directory.

The runtime helper also invokes `.github/scripts/inspect-staging-upload-mapping.sh`.
This second check resolves both `public/uploads` roots, compares their filesystem
device/inode identity, reports whether the Candidate root is a symlink, and
checks read/write/search access for the configured service account when the
diagnostic is running as that same account (default: `deploy`) and reads the
effective mount options with `findmnt` to reject read-only mounts. It does not
create a file to test write access; it uses permission and mount-mode checks only. Expected
pre-cutover state is `SEPARATE DIRECTORIES` and is a cutover blocker, even though
the diagnostic itself can complete successfully. After an explicitly approved
mapping, the required result is `SAME UNDERLYING DIRECTORY` and
`Permission result: PASS` (rwx access plus a read-write mount). `NOT VERIFIED`
means the diagnostic was not run as the service account and cannot prove that
account's permissions; a read-only or unrecognized mount mode is also blocked. Neither mapping
identity nor file checksums prove backup recoverability.

Defaults:
- Live root: /var/www/persoona-staging
- Candidate root: /var/www/persoona-staging-candidate

To compare alternate roots without editing the helper, set
`STAGING_LIVE_ROOT` and/or `STAGING_CANDIDATE_ROOT`. Missing top-level uploads roots
are reported as blockers rather than being created. An optional application upload
area missing on both sides is treated as empty; if it exists on only one side, its
file manifest is compared and any Live-only content is reported. The mapping
helper accepts `STAGING_LIVE_UPLOAD_ROOT`, `STAGING_CANDIDATE_UPLOAD_ROOT` and
`STAGING_SERVICE_USER` overrides. Both helpers are read-only: they do not
create directories, change symlinks, write probe files, or rename/copy/delete assets.
Preserve existing paths while running them.

Interpretation:
- A `Cache-Control` or `Expires` directive at HTTP scope may be inherited by the
  Staging API virtual host; a matching server/location directive may override it.
- A `proxy_hide_header` or `fastcgi_hide_header` line can suppress an upstream
  response header. The filtered output helps identify these cases.
- If the matching Nginx configuration contains no relevant cache/header directive,
  compare the public response with the Backend's expected policy; the public header
  may be supplied by the running application or another proxy layer. Configuration
  text alone does not prove which process serves the live public response.

The filter is covered by a shell fixture test that verifies unrelated virtual hosts,
upstream targets and arbitrary configuration text are not printed.

## After diagnostics

Once the runtime, both Nginx virtual hosts and persistent asset footprints have been reviewed, use [STAGING_CUTOVER_ROLLBACK.md](STAGING_CUTOVER_ROLLBACK.md) for the Staging-only activation preconditions, controlled switch sequence and rollback. It is a planning document, not permission to execute a deployment. Do not switch the WorkingDirectory or Nginx root while asset paths, database history, backup recovery or rollback targets remain unverified.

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

The script reports the selected Candidate checkout SHA/branch/dirty state, the
systemd main PID and unit path, the process working directory, and executable
path. It also reports the Live checkout SHA/branch and only aggregate counts of
tracked changes and untracked paths; Live filenames and contents are never
printed. This makes the code-bearing Live checkout distinguishable from the
Candidate directory while preserving the original dirty/untracked state. It does
not print the unit's Environment or ExecStart values. On a mismatch it reports
only that the value differs or is unset; it never echoes arbitrary runtime values.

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

The manual diagnostic commands in this runbook are read-only. The exact-marker Candidate frontend and backend refreshes described in the
GitHub Actions section are the only automated file-write exceptions. Both are
restricted to the inactive Candidate checkout and have bounded private rollback
copies; neither changes the active Live Staging checkout. Neither the diagnostics
nor that refresh authorizes Staging API activation, Nginx changes, systemd
changes, environment-file edits, database writes, migrations, live payment
actions, or any Production operation. The
database helper performs only bounded SELECT queries inside an explicit
read-only transaction after its fail-closed Staging database checks. Preserve
the output locally and share only the helper's sanitized output; never attach an
EnvironmentFile or secret dump.

## Run the read-only diagnostics through GitHub Actions

The repository now includes
`.github/workflows/staging-runtime-diagnostics.yml`. It can execute reviewed
read-only diagnostic helpers and two exact-marker Candidate refresh helpers
from GitHub Actions against the existing Candidate and live Staging paths. It is triggered by pushes to
`feature/persoona-completion-pass` or manually from the Actions page.

The ordinary workflow path remains **read-only diagnostics**: it does not check
out or replace the Live application, edit Nginx or systemd configuration,
restart a service, write to the database, run migrations, or send payment
requests. It transfers reviewed helpers into a uniquely named temporary
directory under `/tmp`, executes them as the configured SSH user, and removes
that specific temporary directory.

One exact commit message enables a separate pre-diagnostics operation:
`ops(staging): refresh Candidate frontend for Sandbox [RUN-STAGING-CANDIDATE-FRONTEND-REFRESH]`.
That guarded operation can update only the inactive Candidate
`front-end/vite.config.js` overlay and `front-end/dist`. It validates the exact
Candidate HEAD, GitHub Vite blob SHA, uploads symlink, mapped-worktree state,
active API CWD and read-only Nginx frontend root before building. It first saves
the previous Candidate Vite config/dist into a private rollback archive, then
atomically swaps only the Candidate frontend files. It does not touch the Live
Staging checkout, Live uploads, systemd, Nginx, either database, payment
credentials or Production. On failed post-checks it restores the prior Candidate
config/dist. It does not restart or reload any service and does not send payment
requests.

A second exact commit message enables a guarded refresh of the inactive Candidate
application checkout:
\`ops(staging): refresh Candidate backend for Sandbox [RUN-STAGING-CANDIDATE-BACKEND-REFRESH]\`.
The workflow creates and verifies a Git bundle for the exact triggering commit,
excluding the independently pinned Candidate baseline
\`c0c0ed141b66c59024673705ceff557eed44231d\`, then transfers that bundle through
the same unique SSH temporary directory. The remote helper runs as the dedicated
\`deploy\` account and fails closed unless the Candidate is still exactly on that
baseline (`${base}` for the currently synchronized Candidate), the current API process remains active on the separate Live Staging
backend, and the read-only Nginx inspection still shows the fixed Live Staging
frontend root. It also requires the existing Candidate uploads symlink to point
to Live Staging, the preserved original upload snapshot to contain exactly 30
regular files, and the Candidate mapped-worktree checker to accept the current
state. It rejects package-manifest/lockfile changes and any change to tracked
Candidate upload source files; it does not install dependencies.

Before advancing the Candidate Git worktree, the helper stores a private bundle
and the existing Vite config as rollback material. It temporarily removes only
the Candidate uploads symlink (never the Live upload target), resets only the
inactive Candidate checkout to the exact bundled commit, compares the restored
30 tracked upload files byte-for-byte with the separately preserved original
snapshot, removes that verified Candidate copy, and recreates the exact
Live-Staging uploads symlink. It then verifies the mapped worktree, confirms
that the generated Staging environment file, existing Candidate frontend
\`dist\`, payment-ready build metadata and installed \`node_modules\` directories
were not replaced, and checks that the active API PID/CWD and Nginx root are
unchanged. If an intermediate check fails, the helper attempts to restore the
previous Candidate Git revision, Vite overlay and upload symlink; it retains
the private rollback bundle for review. It does not restart the API, reload or
edit Nginx, change either database, run migrations, send payment requests or
touch Production. The refresh is source synchronization only, not activation
or payment acceptance.

The database helper first reads the active
service's \`DATABASE_URL\` without printing it. Before connecting, it requires
independent host and role pins from `STAGING_DATABASE_HOST` and
`STAGING_DATABASE_ROLE`, the exact database name `persoona_staging`, a role
other than the known Production role `persoona_app`, and the `public` schema.
Missing or mismatched pins fail closed before any PostgreSQL connection. The
pins are transferred in a mode-0600 file into a mode-0700 remote temporary
directory, read into the helper environment, and removed; they are not placed
in SSH command arguments or printed. The helper uses the Candidate's installed
PostgreSQL driver and performs only `BEGIN TRANSACTION READ ONLY`, bounded
`SELECT` queries, and `ROLLBACK`. It compares every applied
`_prisma_migrations` checksum against the Candidate migration SQL files and
reports unapplied Candidate migrations without applying them. Connection
strings, hostnames, usernames and passwords are never printed. This check does
not verify backup/restore validity or prove Production encryption keys or
storage are independent; those remain separate release gates. The report is uploaded as a GitHub Actions
artifact for seven days, including when the remote diagnostic exits with an
error. The job is restricted to the repository owner and Candidate branch,
uses read-only GitHub token permissions, and requires strict SSH host-key
verification from a pinned `known_hosts` value. It never uses `ssh-keyscan`
or disables host-key checks.

Before the remote helpers run, the workflow calculates Git object identifiers
from the exact triggering GitHub commit for the application-bearing paths:
`front-end/src`, `front-end/public`, `front-end/index.html`,
`front-end/vite.config.js`, frontend package manifest and lockfile;
`back-end/src`, Prisma schema/migrations, tracked backend public assets,
`server.js`, backend package manifest and lockfile; and
`prisma.config.ts`. It passes only these non-secret SHA values
to the remote helper. The helper compares each identifier with the selected
Candidate checkout and fails closed on any mismatch or incomplete fingerprint
set. This deliberately does not require the entire commit SHA to match: changes
limited to `.github`, documentation, or backend `.gitignore` do not make an
otherwise identical application build appear stale. A change to application
source, migrations, frontend content, runtime entrypoint, or dependency files
does block the check.

### One-time GitHub repository secrets

For remote execution, configure these secrets once under
**Repository → Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
| --- | --- |
| `STAGING_SSH_HOST` | Staging server hostname or IPv4 address |
| `STAGING_SSH_USER` | SSH account permitted to read the Staging checkout, process metadata, Nginx configuration and asset directory metadata |
| `STAGING_SSH_PRIVATE_KEY` | Complete private-key file contents for that SSH account; never commit it or put it in a workflow variable |
| `STAGING_SSH_PRIVATE_KEY_PASSPHRASE` | **Optional.** Passphrase for an encrypted private key; store it separately from the private-key secret |
| `STAGING_SSH_KNOWN_HOSTS` | Pinned host-key line(s) for the Staging host, obtained from a trusted server/hosting control plane |
| `STAGING_DATABASE_HOST` | Exact Staging PostgreSQL hostname, independently obtained from the trusted hosting/database control plane |
| `STAGING_DATABASE_ROLE` | Exact dedicated Staging database role, independently verified and not `persoona_app` |

For the database pins, `STAGING_DATABASE_HOST` must be only the exact
Staging PostgreSQL DNS hostname or IP address (no scheme, credentials, path or
port); `STAGING_DATABASE_ROLE` must be only the exact dedicated non-Production
PostgreSQL role name. Obtain both from the trusted hosting/database control plane
or a DBA who can independently identify the Staging database. Do not copy them
from the active `DATABASE_URL` and treat that as independent verification. The
read-only helper compares these pins with the service URL before any database
connection, then rechecks the connected database name, role and read-only
transaction state. Missing or mismatched pins mean **no PostgreSQL connection**.

An optional `STAGING_SSH_PORT` secret can override port 22. For a non-default
port, the pinned host entry must use the OpenSSH `[hostname]:port` format.
If a passphrase is supplied, the workflow uses it only to unlock the private key
inside the ephemeral GitHub-hosted runner and removes encryption from that
temporary copy for the non-interactive SSH client. The stored GitHub Secret is
not modified, and neither the private key nor passphrase is printed. The workflow
also compares the derived public-key fingerprint with the pinned Staging
authorized-key fingerprint before attempting SSH.
Do not obtain the trusted host key from an unverified network response. The
workflow validates that the pinned entry matches the configured hostname/port
before connecting.

The SSH account should have the minimum read permissions required by these
checks. The runtime environment inspection reads only the explicit non-secret
allowlist documented above; it never dumps the EnvironmentFile or arbitrary
process environment.

For Nginx, the helper resolves the executable to an absolute path and first tries
only the read-only command `sudo -n <absolute-nginx-path> -T`; if that is not
authorized, it falls back to `<absolute-nginx-path> -T` as the SSH user. It
never invokes a privileged shell, reload, restart, or configuration write. The
full `nginx -T` dump is captured in a mode-0700 temporary directory, filtered
to the approved directives, and deleted on exit. If both attempts fail because
the account lacks permission, an administrator can grant only the exact
read-only command. First confirm the executable path with `command -v nginx`,
then create a sudoers drop-in using `sudo visudo -f
/etc/sudoers.d/persoona-staging-nginx-diagnostics` containing the following
line (replace `/usr/sbin/nginx` with the exact path returned above):

```sudoers
deploy ALL=(root) NOPASSWD: /usr/sbin/nginx -T
```

Validate it with
`sudo visudo -cf /etc/sudoers.d/persoona-staging-nginx-diagnostics`.
Do not grant `deploy` unrestricted sudo access. The workflow must be rerun
after this narrowly scoped permission is approved and installed.

If all four SSH secrets are absent, the workflow reports
`SKIPPED — SSH credentials are not configured` and exits without connecting.
A partially configured SSH set fails closed and reports only the names of
missing SSH secret keys, never their values. The database identity pins are
separately required for the database sub-check: if either is missing or does
not match the active service's URL, the helper reports BLOCKED without opening
a PostgreSQL connection; the remaining read-only host diagnostics still run.
Once configured, every push to the Candidate branch starts the read-only
diagnostic automatically; the report appears under
the run's **Artifacts** section as
`staging-runtime-diagnostics-<run-id>`.

This is a one-time credential configuration, not a recurring terminal task.
The GitHub connector cannot create or read repository Actions secrets, and this
workflow does not attempt to infer or retrieve credentials from the server.

**Safety boundary:** an ordinary workflow run authorizes only the described
read-only inspection. The exact frontend refresh marker authorizes only the
inactive Candidate Vite config/dist refresh; the exact backend refresh marker
authorizes only the guarded inactive Candidate Git source synchronization.
Both use private rollback procedures and leave the active Live Staging checkout,
API process, Nginx, databases, payment settings and Production untouched. Neither
marker authorizes Candidate API activation, a service restart, payment requests,
live-payment enablement, or any Production action.
