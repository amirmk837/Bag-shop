import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const workflowPath = path.resolve(
  process.cwd(),
  ".github/workflows/project-checks.yml"
);
const workflow = fs.readFileSync(workflowPath, "utf8");

test("pull requests review only introduced runtime dependency changes", () => {
  const block = workflow.match(
    /  dependency-review:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  );
  assert.ok(block, "dependency-review job must exist");
  assert.match(block[0], /if:\s*github\.event_name == 'pull_request'/);
  assert.match(block[0], /actions\/dependency-review-action@v5/);
  assert.match(block[0], /fail-on-scopes:\s*runtime/);
});

test("high and critical introduced runtime vulnerabilities fail the PR check", () => {
  const block = workflow.match(
    /  dependency-review:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  )?.[0];
  assert.ok(block);
  assert.match(block, /fail-on-severity:\s*high/);
  assert.match(block, /show-patched-versions:\s*true/);
  assert.match(block, /retry-on-snapshot-warnings:\s*true/);
});

test("dependency review has least-privilege token permissions", () => {
  const block = workflow.match(
    /  dependency-review:\n([\s\S]*?)(?=\n  [a-z0-9_-]+:\n|$)/
  )?.[0];
  assert.ok(block);
  assert.match(block, /permissions:\s*\n\s+contents:\s*read/);
  assert.doesNotMatch(block, /pull-requests:\s*write|contents:\s*write/);
});
