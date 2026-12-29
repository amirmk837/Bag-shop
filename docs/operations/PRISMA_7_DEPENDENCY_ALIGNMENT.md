# Prisma ORM 7 dependency alignment

Last verified: 2026-12-27 (UTC)

## Exact package versions

The Persoona backend is intentionally pinned to Prisma ORM 7 for the current release candidate:

```json
{
  "dependencies": {
    "prisma": "7.10.1",
    "@prisma/client": "7.10.1",
    "@prisma/adapter-pg": "7.10.1"
  }
}
```

The generated `back-end/package-lock.json` resolves the related Prisma runtime and driver packages to the same `7.10.1` release. Use `npm ci` for installs; do not install an unversioned global Prisma CLI in this project.

## Verification evidence

GitHub Actions run [52122301195](https://github.com/amirmk837/Bag-shop/actions/runs/52122301195) completed successfully on 27 December 2026. The job:

1. Generated exact-version `package.json` and lockfile using npm.
2. Installed that lockfile with `npm ci`.
3. Verified `prisma`, `@prisma/client` and `@prisma/adapter-pg` all report `7.10.1`.
4. Passed Prisma schema validation and Client generation.
5. Applied migrations only to a disposable PostgreSQL 16 CI database.
6. Passed backend unit and PostgreSQL integration/concurrency tests.

Artifact `17981246651` contains the exact generated package files and SHA-256 checksums.

## Prisma 8 is a separate upgrade

Prisma ORM 8.0.1 became generally available on 25 December 2026. It changes the CLI and runtime model and requires a separately planned migration. Prisma's current release-status notice says Prisma 7 remains supported until 22 June 2028. Keep this release on Prisma 7; do not move to Prisma 8 as an incidental dependency update.

Official references:
- https://www.prisma.io/docs/orm/release-status
- https://www.prisma.io/changelog/2026-12-25

## Database safety

The dependency alignment did not change `schema.prisma`, migration SQL, or any database outside disposable CI. Production and Staging migration status, checksums and backups remain separate release gates. Never use `prisma db push` or `migrate reset` to complete a package update.
