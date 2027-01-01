import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const workflow = fs.readFileSync(
  path.resolve(process.cwd(), ".github/workflows/staging-pr96-sandbox-e2e.yml"),
  "utf8",
);

test("PR96 paid-order acceptance is manual, owner-only, main-only and explicitly confirmed", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.match(workflow, /github\.actor == github\.repository_owner/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /confirmation:/);
  assert.match(workflow, /RUN-PR96-STAGING-SANDBOX-E2E/);
  assert.match(workflow, /candidate_sha:/);
  assert.doesNotMatch(workflow, /^\s+push\s*:/m);
  assert.doesNotMatch(workflow, /^\s+pull_request\s*:/m);
  assert.match(workflow, /permissions:\s*\n\s+contents:\s+read\s+pull-requests:\s+read/);
});

test("Candidate input is pinned to the exact open Draft PR96 head and production baseline", () => {
  for (const required of [
    "pulls/96",
    ".number == 96",
    '.state == "open"',
    ".draft == true",
    ".merged == false",
    '.head.ref == "production/checkout-modernization-657a7ad"',
    ".head.sha == $expected_sha",
    ".head.repo.full_name == $expected_repo",
    '.base.ref == "production/release-657a7ad"',
    '.base.sha == "657a7ad95faf0d0cdc26d3b336db054b0a0ab277"',
    "refs/pull/96/head:refs/remotes/origin/pull/96/head",
    '[[ "$fetched_sha" == "$CANDIDATE_SHA" ]]',
    'echo "STAGING_RELEASE_SHA=$CANDIDATE_SHA" >> "$GITHUB_ENV"',
  ]) {
    assert.ok(workflow.includes(required), "Missing exact PR96 candidate pin: " + required);
  }
  assert.match(workflow, /Authorization: Bearer \$GH_TOKEN/);
});

test("active Staging API process and Web pointer must both resolve to the exact immutable Candidate", () => {
  assert.match(workflow, /\[\[ "\$\(id -un\)" == "deploy" && "\$\(id -u\)" != "0" \]\]/);
  assert.match(workflow, /SHA256:uT8sYGwU2zk\/Fxy6Ej5jLfs5UwQ\+fvXUYcDuodMmRVc/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.match(workflow, /UserKnownHostsFile=/);
  assert.match(workflow, /ssh-keygen -F/);
  assert.doesNotMatch(workflow, /ssh-keyscan|StrictHostKeyChecking=no|accept-new/);
  assert.match(workflow, /systemctl is-active --quiet persoona-staging-api\.service/);
  assert.match(workflow, /persoona-staging-api-current/);
  assert.match(workflow, /persoona-staging-web-current/);
  assert.match(workflow, /process_cwd=.*\/proc\/\$pid\/cwd/);
  assert.match(workflow, /process_cwd" == "\$api_root"/);
  assert.match(workflow, /web_root" == "\$release_root\/front-end\/dist"/);
  for (const runtimePin of [
    'runtime_value NODE_ENV)" == "production"',
    'runtime_value STAGING_ENVIRONMENT)" == "true"',
    'runtime_value PORT)" == "5001"',
    'runtime_value ZARINPAL_SANDBOX)" == "true"',
    'runtime_value ZARINPAL_LIVE_PAYMENTS_ALLOWED)" == "false"',
    'runtime_value PAYMENT_CALLBACK_URL)" == "https://staging-api.persoona.ir/api/payments/callback"',
  ]) {
    assert.ok(workflow.includes(runtimePin), "Missing active API runtime guard: " + runtimePin);
  }
  assert.match(workflow, /while IFS= read -r -d '' entry/);
  assert.doesNotMatch(workflow, /echo .*ZARINPAL|echo .*PAYMENT_CALLBACK_URL/);
  assert.doesNotMatch(workflow, /systemctl\s+(?:restart|stop|start|reload)|nginx\s+-s\s+reload/i);
});

test("served Staging build must match the exact Candidate and keep live payments disabled", () => {
  assert.match(workflow, /persoona-staging-build\.json/);
  assert.match(workflow, /build\.sourceCommit !== expectedSourceCommit/);
  assert.match(workflow, /paymentFlowReady: true/);
  assert.match(workflow, /serverLivePaymentsAllowed: false/);
  assert.match(workflow, /apiOrigin: backendOrigin \+ "\/api"/);
  assert.match(workflow, /STAGING_ACTIVE_API_RELEASE_SHA/);
  assert.match(workflow, /STAGING_ACTIVE_WEB_RELEASE_SHA/);
});

test("Sandbox availability is checked before creating the synthetic customer or writing a cart", () => {
  const availability = workflow.indexOf('request("/api/payments/availability")');
  const register = workflow.indexOf('request("/api/auth/register"');
  const cart = workflow.indexOf('request("/api/cart/items"');
  assert.ok(availability >= 0 && register > availability && cart > register);
  assert.ok(workflow.indexOf('availability.data?.data?.environment !== "SANDBOX"') > availability);
});

test("browser E2E starts only a pinned Zarinpal Sandbox payment and verifies one paid order", () => {
  for (const required of [
    'environment !== "SANDBOX"',
    'paymentUrl.hostname !== "sandbox.zarinpal.com"',
    'paymentUrl.pathname.startsWith("/pg/StartPay/")',
    'state?.paymentStatus !== "PAID"',
    'state?.orderStatus !== "PAID"',
    'typeof state?.refId !== "string"',
    "verifiedAt",
    'matchingOrders.length !== 1',
    'matchingOrders[0].status !== "PAID"',
    "Duplicate Sandbox callback was not idempotent.",
    "Replaying the original idempotency key did not return the same paid order.",
    "productAfter?.count",
    "initialProductStock - 1",
    "STAGING_STOCK_DECREMENT=PASS; exactly one unit",
    "STAGING_PRODUCTION_PAYMENT_REQUESTS=NONE",
  ]) {
    assert.ok(workflow.includes(required), "Missing Sandbox acceptance assertion: " + required);
  }
  assert.match(workflow, /getByRole\("button", \{ name: "پرداخت", exact: true \}\)/);
  assert.match(workflow, /getByRole\("button", \{ name: "انصراف", exact: true \}\)/);
  assert.match(workflow, /STAGING_ZARINPAL_SANDBOX_CONTROL_COUNT/);
  assert.equal(workflow.includes("STAGING_ZARINPAL_SANDBOX_CONTROLS="), false);
  assert.equal(workflow.includes("gatewayControls ="), false);
  assert.doesNotMatch(
    workflow,
    /console\.log\([^\n]*\+\s*(?:password|phone|state\.refId)\b/i,
  );
});

test("synthetic test identities are unique and Staging side effects are documented, not silently removed", () => {
  assert.match(workflow, /crypto\.randomBytes\(2\)/);
  assert.match(workflow, /crypto\.randomInt\(10000000, 99999999\)/);
  assert.match(workflow, /STAGING_TEST_ORDER_RETAINED=YES/);
  assert.match(workflow, /STAGING_STOCK_EFFECT=ONE_UNIT_DECREMENTED/);
  assert.match(workflow, /test records are retained for audit/);
  assert.match(workflow, /no automatic customer or order deletion is attempted/);
  assert.doesNotMatch(workflow, /prisma\s+db\s+push|migrate\s+reset|DROP\s+DATABASE/i);
});

test("inline browser checkout script has valid Node.js module syntax", () => {
  const lines = workflow.split(String.fromCharCode(10));
  const start = lines.findIndex((line) => line.includes("node --input-type=module <<'NODE'"));
  assert.ok(start >= 0, "Inline Node.js checkout script must exist.");

  const end = lines.findIndex((line, index) => index > start && line.trim() === "NODE");
  assert.ok(end > start, "Inline Node.js checkout script heredoc must close.");

  const source = lines
    .slice(start + 1, end)
    .map((line) => line.startsWith("          ") ? line.slice(10) : line)
    .join(String.fromCharCode(10)) + String.fromCharCode(10);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-pr96-sandbox-e2e-"));
  const scriptPath = path.join(directory, "checkout-acceptance.mjs");
  try {
    fs.writeFileSync(scriptPath, source, { flag: "wx", mode: 0o600 });
    execFileSync(process.execPath, ["--check", scriptPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("workflow reports retained test records and stock side effects even when the job fails", () => {
  assert.match(workflow, /Report Staging test side effects/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /A successful run creates one synthetic test customer and one paid Sandbox order/);
  assert.match(workflow, /A successful order decrements one Staging inventory unit/);
  assert.match(workflow, /A failed run may leave partial Staging test data/);
});
