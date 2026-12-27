# Production migration-history safety gate

Last verified: 27 December 2026 (UTC)

## Pinned baseline

- Last known Production source: 657a7ad95faf0d0cdc26d3b336db054b0a0ab277.
- Snapshot file: .github/migration-baseline.json.
- Snapshot contents: 58 files from back-end/prisma/migrations (57 migration SQL files and migration_lock.toml).
- The Git blob SHA of the manifest is pinned in .github/scripts/check-additive-migrations.mjs.

The Candidate branch has a different commit graph from that Production commit. The gate therefore compares paths and blob SHAs in the current Git tree against the manifest; it does not require the Production commit to be an ancestor.

## CI enforcement

The Backend job in Project checks runs these commands before installing Backend dependencies:

~~~sh
node --test .github/scripts/check-additive-migrations.test.mjs
node .github/scripts/check-additive-migrations.mjs
~~~

CI rejects missing or modified baseline files, an altered manifest, unexpected paths under the migration directory, and new SQL containing DROP, TRUNCATE, DELETE FROM, UPDATE ... SET, existing-column type rewrites, SET NOT NULL, NOT NULL without a default, CREATE OR REPLACE, procedural DO/EXECUTE or stored function/procedure definitions.

Allowed patterns include new tables, nullable columns, indexes, foreign keys, NOT NULL columns with a default and intentionally empty compatibility migrations.

## Baseline update policy

Do not regenerate the baseline from main, a feature branch or an unverified deployment.

A baseline refresh requires an explicitly approved and completed Production release, recording the exact deployed source SHA, read-only verification of deployed migration history/checksums, and a separately reviewed PR updating both the manifest and its pinned SHA.

Never edit or delete a deployed migration to resolve drift. Add a new migration.

## Verified CI evidence — 27 December 2026

On Candidate source head 1b1e03a9a30716c8cd1cf839809ec77f302eb978:
- [Project checks Push 52124074930](https://github.com/amirmk837/Bag-shop/actions/runs/52124074930) — PASS.
- [Project checks PR 52124079633](https://github.com/amirmk837/Bag-shop/actions/runs/52124079633) — PASS.

CI confirmed all 58 baseline files unchanged and exactly four new SQL migration files. All four passed the static gate. The same Project checks run applied migrations only to disposable PostgreSQL 16 and passed backend unit and PostgreSQL integration/concurrency tests.

## Limitations

This is a conservative static SQL safeguard, not a full PostgreSQL parser. It cannot prove that every SQL construct is non-destructive, predict index/constraint lock duration on production data, verify live _prisma_migrations checksums, or prove that backups restore successfully.

Before any live migration, independently verify actual migration status/checksums, table sizes and lock behavior, perform a backup/restore rehearsal, and complete Staging acceptance. This CI gate is not authorization to migrate Production.
