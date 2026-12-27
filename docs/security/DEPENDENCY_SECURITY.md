# Dependency security controls

## Pull request admission

The `runtime-dependency-audit` job in
`.github/workflows/project-checks.yml` runs for pull requests and audits the
complete production dependency graph from both committed npm lockfiles:

- `front-end`: `npm audit --omit=dev --audit-level=high`
- `back-end`: `npm audit --omit=dev --audit-level=high`

A high or critical vulnerability anywhere in either production dependency
graph fails the PR job. This checks the final candidate graph rather than only
the package versions that changed in the PR. It avoids allowing an already
present vulnerable runtime dependency to pass just because that dependency was
not modified in the current change.

The job uses `contents: read` only. It does not publish PR comments, request
write permissions, update lockfiles, or modify packages.

## Why the GitHub Dependency Review API is not the active gate

A trial of `actions/dependency-review-action@v5` on this public repository
reached the GitHub Dependency Review endpoint but received HTTP
`403 Forbidden` from
`GET /repos/{owner}/{repo}/dependency-graph/compare/{basehead}`. The log did
not identify a vulnerable package; it was an API access/availability failure,
not a vulnerability finding. The connected integration does not expose
repository security-feature settings, so the precise cause cannot currently be
confirmed from this workflow.

The dependency-review Action was therefore replaced by the two direct npm
production audits. This is a conservative vulnerability gate over the full
candidate dependency graph, but it is not a full replacement for GitHub's
dependency-diff visualization and does not enforce license-delta policy.
Re-enable the native Dependency Review Action only after its API endpoint is
confirmed accessible and the action passes on this repository.

## Lockfile and installed-package checks

Project Checks additionally run `npm ci` against both committed lockfiles.
The frontend reports the full dependency audit separately; this is diagnostic
visibility for development dependencies and is not silently conflated with
the production dependency gate.

Dependabot is already configured for weekly updates in:
- `/back-end` (npm)
- `/front-end` (npm)
- `/` (GitHub Actions)

The existing Dependabot pull-request limit and labels remain unchanged.

## Scope and limitations

- The npm audits check known vulnerabilities in the current lockfile-resolved
  production dependency graphs. They are not a license compliance check.
- `npm audit --omit=dev` evaluates the candidate's lockfile dependency graph;
  it does not prove that the production server is running the same lockfiles or
  that its image/package cache is current.
- A clean result does not replace CodeQL, secret scanning, lockfile review,
  source review, or deployment artifact provenance.
- Dependabot does not automatically merge updates.
- Branch protection must separately require the applicable check before merge.
  The connected GitHub integration cannot currently read or modify the
  repository's branch-protection endpoint (GitHub returns 403); the rulesets
  read endpoint currently returns an empty list.

## Release gate

A release candidate must have:
1. Successful Project Checks, including both production dependency audits and
   the dependency-policy regression test.
2. Successful SEO, Outbox, and CodeQL workflows.
3. Human review of lockfile changes and the actual dependency diff.
4. Native Dependency Review restored only after the GitHub compare endpoint is
   accessible and verified.

This document does not authorize dependency changes directly on Production,
live deployment, database changes, or bypassing the existing Draft PR gate.
