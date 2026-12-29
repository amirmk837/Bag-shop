# Protect the main branch

Last reviewed: 2026-12-27 (UTC)

## Current observed state

- Default branch: `main`.
- The latest branch metadata response reports `protected: false`.
- The repository Rulesets endpoint returned an empty list.
- The connected GitHub integration receives HTTP 403 for `GET /repos/{owner}/{repo}/branches/main/protection`; it cannot create or change branch protection from this session.
- The repository owner has Admin permission, so the owner can apply the policy through GitHub repository Settings.
- PR #51 must remain OPEN and Draft until the Staging release gates and human review are complete. This document does not approve or request its merge.

## Recommended rule

In GitHub, open **Settings → Branches → Add branch protection rule** and set the branch name pattern to `main`.

Enable:

1. **Require a pull request before merging.** Do not allow direct pushes to `main`. If another trusted maintainer is available, require one approval from someone other than the PR author and dismiss stale approvals. Do not configure an approval rule that the only maintainer cannot satisfy.
2. **Require conversation resolution before merging.**
3. **Require status checks to pass before merging.** Select the exact job contexts listed below. Do not select only the workflow display name when GitHub offers the individual job context.
4. **Require branches to be up to date before merging** so the required checks apply to the current merge base.
5. Keep force-pushes and branch deletion restricted. Do not add administrator bypass unless there is a documented emergency procedure and audit trail.

Do not require signed commits, linear history, code-owner approval, or a minimum number of approvals beyond the team’s actual reviewer capacity without checking that the current collaboration model can satisfy those controls.

## Required status-check contexts

These exact successful job names were observed on the Candidate PR validation runs:

| Workflow | Required check context |
| --- | --- |
| Project checks | `backend` |
| Project checks | `browser-smoke` |
| Project checks | `Staging host-isolation policy` |
| Project checks | `frontend` |
| Project checks | `Audit all runtime dependency graphs` |
| SEO browser validation | `seo-browser-tests` |
| Admin notification Outbox checks | `backend-outbox` |
| Admin notification Outbox checks | `frontend-checks` |
| CodeQL security analysis | `Analyze JavaScript and TypeScript (javascript-typescript)` |

The source evidence is the latest successful Candidate PR checks:
- Project checks: https://github.com/amirmk837/Bag-shop/actions/runs/52148489004
- SEO browser validation: https://github.com/amirmk837/Bag-shop/actions/runs/52148489003
- Admin notification Outbox: https://github.com/amirmk837/Bag-shop/actions/runs/52148489020
- CodeQL: https://github.com/amirmk837/Bag-shop/actions/runs/52148489017

Before saving the rule, confirm the check names in GitHub’s selector for the current default branch; GitHub may show a check source/provider next to each name. Do not choose obsolete names from earlier workflows.

## Staging release gate

The public Staging preflight is intentionally **not listed as a permanent required `main` check yet**. It currently fails because the live Sitemap emits a Production cache policy and Production product URLs. It must remain a hard release blocker for any Staging/Production release, but making it a permanent branch rule before the Staging runtime is reconciled would block unrelated code merges as well.

After Staging is corrected and the complete preflight passes consistently, consider adding its exact successful job context as an additional required check for release-bound changes.

The read-only Staging runtime diagnostics workflow is informational and is not a required merge check: the SSH step is currently skipped until its four repository secrets and pinned host key are configured. A skipped diagnostic must never be treated as a successful live-host verification.

## Save and verify

1. Save the rule for `main`.
2. Re-open Settings → Branches and verify that `main` is listed as protected.
3. Confirm that GitHub shows the expected nine required status-check contexts.
4. Verify that a direct push is blocked and that a Draft PR cannot be merged.
5. Do not convert PR #51 from Draft or merge it as part of this configuration task.

Repository settings page: https://github.com/amirmk837/Bag-shop/settings/branches

**Important:** this repository setting has not been changed by the connected integration. The observed current state remains unprotected until an administrator saves and verifies the rule in GitHub Settings.