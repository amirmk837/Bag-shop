import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/project-checks.yml"
);
const workflow = fs.readFileSync(workflowPath, "utf8");

test("runtime dependency gate runs only for pull requests", () => {
  const block = workflow.match(
    /  runtime-dependency-audit:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  );
  assert.ok(block, "runtime dependency audit job must exist");
  assert.match(block[0], /if:\s*github\.event_name == 'pull_request'/);
  assert.match(block[0], /permissions:\s*\n\s+contents:\s*read/);
});

test("both production dependency graphs are audited at the high severity threshold", () => {
  const block = workflow.match(
    /  runtime-dependency-audit:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  )?.[0];
  assert.ok(block);
  assert.match(block, /working-directory:\s*front-end[\s\S]*?npm audit --omit=dev --audit-level=high/);
  assert.match(block, /working-directory:\s*back-end[\s\S]*?npm audit --omit=dev --audit-level=high/);
});

test("runtime dependency gate does not require write permissions or bypass npm audit", () => {
  const block = workflow.match(
    /  runtime-dependency-audit:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  )?.[0];
  assert.ok(block);
  assert.doesNotMatch(block, /contents:\s*write|pull-requests:\s*write/);
  assert.doesNotMatch(block, /continue-on-error:\s*true|\|\|\s*true/);
  assert.doesNotMatch(block, /warn-only:\s*true/);
  assert.doesNotMatch(block, /dependency-review-action/);
});
