# Dependency security controls

## Pull request admission

The `dependency-review` job in `.github/workflows/project-checks.yml`
compares dependency changes introduced by a pull request with its base ref.
It blocks newly introduced **high** or **critical** vulnerabilities in
runtime-scoped dependencies. The action also reports patched-version guidance
in its job summary. The check is intentionally scoped to runtime dependencies:
the production deployment surface is the hard gate, while development-tool
findings remain visible through the existing full frontend audit report and
can be prioritized without treating every development-only advisory as a
production blocker.

The policy uses `actions/dependency-review-action@v5` and the minimum
`contents: read` workflow permission. It does not publish PR comments or
request write access. Snapshot warnings are retried to reduce transient
dependency-graph timing failures.

## Lockfile and installed-package checks

Project Checks additionally run `npm ci` against both committed lockfiles.
The frontend and backend production dependency audits use:

```sh
npm audit --omit=dev --audit-level=high
```

The frontend reports the full dependency audit separately; this is diagnostic
visibility for development dependencies and is not silently conflated with
the production dependency gate.

Dependabot is already configured for weekly updates in:
- `/back-end` (npm)
- `/front-end` (npm)
- `/` (GitHub Actions)

The existing Dependabot pull-request limit and labels remain unchanged.

## Scope and limitations

- Dependency Review evaluates dependency changes in the pull request; it is
  not a substitute for periodic review of all packages already present on the
  default branch.
- `npm audit --omit=dev` evaluates the currently installed production package
  graph from each lockfile; it does not prove that the production server is
  running the same lockfiles or that its image/package cache is current.
- A clean result does not replace CodeQL, secret scanning, lockfile review,
  source review, or deployment artifact provenance.
- The policy does not automatically update dependencies or merge Dependabot
  pull requests.
- Branch protection must separately require the applicable check before merge.
  The connected GitHub integration cannot currently read or modify the
  repository's branch-protection endpoint (GitHub returns 403); the rulesets
  read endpoint currently returns an empty list.

## Release gate

A release candidate must have:
1. Successful Project Checks, including the production dependency audit and
   dependency-review policy test.
2. Successful Dependency Review on the PR itself.
3. Successful CodeQL analysis.
4. Human review of lockfile changes and the actual dependency diff.

This document does not authorize dependency changes directly on Production,
live deployment, database changes, or bypassing the existing Draft PR gate.
