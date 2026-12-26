# Prisma 8 dual-client spike runbook

This file is intentionally stored under `back-end/` so changes to the spike runbook exercise the branch-only validation workflow. It does not participate in the runtime build.

## Runner contract

1. Start an ephemeral PostgreSQL 16 service with CI-only credentials.
2. Install the committed Prisma 7 dependency tree from the lockfile.
3. Run the official Prisma initializer with explicit consent (`--confirm back-end`). The initializer is expected to rename the Prisma 7 CLI package to `@prisma/prisma7`, preserve its configuration as `prisma7.config.ts`, and install the Prisma 8 PostgreSQL toolchain.
4. Verify Prisma 7 and Prisma 8 CLI entry points independently.
5. Generate the Prisma 7 client and emit the Prisma 8 schema contract.
6. Apply only the existing Prisma 7 migrations to the disposable database.
7. Run the existing unit and PostgreSQL integration/concurrency tests.
8. Archive the generated package manifest, lockfile, configs and Prisma 8 contract for inspection.

## Hard safety rules

- Never expose production or staging credentials to this workflow.
- Never run Prisma 8 database signing, baseline creation, migration planning, or schema writes here.
- Never replace the runtime Prisma 7 singleton in this setup-only phase.
- Never move order, payment, stock, cart, bank-transfer or notification transactions to Prisma 8 as part of this spike.
- Any generated dependency/configuration changes stay inside the runner artifact until manually reviewed and ported to the experiment branch.

## Expected initializer consent

The CLI refuses to rename the installed Prisma 7 CLI unless the operator explicitly consents. Non-interactive CI must pass `--confirm back-end`; piping stdin is not an approval mechanism.

## Review gates

A green setup workflow is necessary but not sufficient. Review the generated files, exact dependency versions, client output paths, Prisma 7 config rename, and generated Prisma 8 contract before implementing any route migration. Then add focused API contract tests for the singleton site settings and category endpoints before routing reads to Prisma 8.
