# Production migration-history safety gate

Last verified: 27 December 2026 (UTC)

## Pinned baseline

- Last known Production source commit: 657a7ad95faf0d0cdc26d3b336db054b0a0ab277.
- Snapshot file: .github/migration-baseline.json.
- Snapshot contains 58 files from back-end/prisma/migrations: 57 migration SQL files plus migration_lock.toml.
- The Git blob SHA of the manifest is pinned in .github/scripts/check-additive-migrations.mjs.

The Candidate has a different commit graph from that Production commit. The gate therefore compares file paths and blob SHAs in the current Git tree to the manifest; it does not depend on Production being an ancestor.

## CI enforcement

The Backend job in Project checks runs the tests and safety gate before installing backend dependencies:

~~~sh
node --test .github/scripts/check-additive-migrations.test.mjs
node .github/scripts/check-additive-migrations.mjs
~~~

CI fails if a baseline migration file is missing or changed, the pinned manifest is modified, or an unexpected file is added under the migration directory. New files must use the timestamped migration.sql path format.

New SQL is statically rejected for DROP, TRUNCATE, DELETE FROM, UPDATE ... SET (including CTE updates), existing-column type rewrites, SET NOT NULL, adding NOT NULL without a default, CREATE OR REPLACE, procedural DO/EXECUTE or stored function/procedure definitions.

Allowed patterns include new tables, nullable columns, indexes, foreign keys, NOT NULL columns with a default and intentionally empty compatibility migrations.

## Baseline update policy

Do not regenerate the baseline from main, a feature branch or an unverified deployment.

A baseline refresh requires an explicitly approved and completed Production release, recording the exact deployed source SHA, read-only verification of deployed migration history/checksums, and a separately reviewed PR updating both the manifest and its pinned SHA.

Never edit or delete a deployed migration to resolve drift. Add a new migration.

## Verified CI evidence — 27 December 2026

On Candidate source head 1c7381b54920d95d803c214f41487386d7ae3dae:
- [Project checks — Push 52124698408](https://github.com/amirmk837/Bag-shop/actions/runs/52124698408): success.
- [Project checks — PR 52124703507](https://github.com/amirmk837/Bag-shop/actions/runs/52124703507): success.
- Migration gate tests: 12/12 passed.
- The manifest confirmed 58 historical files unchanged and exactly four new migration SQL files. The same CI run applied migrations only to disposable PostgreSQL 16 and passed unit/integration/concurrency tests.

## Limitations

This is a conservative static SQL safeguard, not a full PostgreSQL parser. It cannot prove that every SQL construct is non-destructive, predict index/constraint lock duration on production data, verify live _prisma_migrations checksums, or prove that backups restore successfully.

Before any live migration, independently verify actual migration status/checksums, table sizes and lock behavior, perform a backup/restore rehearsal, and complete Staging acceptance. This CI gate is not authorization to migrate Production.
