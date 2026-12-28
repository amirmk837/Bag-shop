import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const refreshPath = path.resolve(root, ".github/scripts/refresh-staging-candidate-backend.sh");
const refresh = fs.readFileSync(refreshPath, "utf8");
const workflowPath = path.resolve(root, ".github/workflows/staging-runtime-diagnostics.yml");
const workflow = fs.readFileSync(workflowPath, "utf8");

test("Candidate backend refresh is pinned to one inactive Staging checkout and baseline", () => {
  assert.match(refresh, /EXPECTED_CALLER="deploy"/);
  assert.match(refresh, /CANDIDATE_ROOT="\/var\/www\/persoona-staging-candidate"/);
  assert.match(refresh, /LIVE_ROOT="\/var\/www\/persoona-staging"/);
  assert.match(refresh, /EXPECTED_BASE_HEAD="a13e4c5d7f957eec34911e552495717f5167a9fc"/);
  assert.match(refresh, /id -un.*EXPECTED_CALLER/);
  assert.match(refresh, /"\$old_head" == "\$baseline_head"/);
  assert.match(refresh, /candidate_real.*CANDIDATE_ROOT/);
  assert.match(refresh, /live_real.*LIVE_ROOT/);
  assert.match(refresh, /persoona-staging-api\.service/);
  assert.match(refresh, /\/proc\/\$main_pid\/cwd/);
  assert.match(refresh, /EXPECTED_BASE_HEAD/);
  assert.doesNotMatch(refresh, /\\\\\$\\{/);
  assert.match(refresh, /"\$\{#preserved_runs\[@\]\}"/);
  assert.match(refresh, /PRESERVED_ROOT\/\$\{preserved_runs\[0\]\}\/uploads/);
  assert.match(refresh, /another Candidate source refresh is running/);
});

test("refresh imports only an exact descendant Git bundle and refuses package or upload source changes", () => {
  assert.match(refresh, /candidate-source-update\.bundle/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" bundle verify/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" fetch --quiet "\$bundle"/);
  assert.match(refresh, /merge-base --is-ancestor "\$baseline_head" "\$target_head"/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" diff --quiet "\$baseline_head" "\$target_head"/);
  assert.match(refresh, /back-end\/package\.json back-end\/package-lock\.json front-end\/package\.json front-end\/package-lock\.json/);
  assert.match(refresh, /back-end\/public\/uploads/);
  assert.doesNotMatch(refresh, /git -C "\$CANDIDATE_ROOT" fetch origin/);
  assert.doesNotMatch(refresh, /npm (?:install|ci)|pnpm install|yarn install/);
});

test("Candidate source refresh preserves the mapped upload snapshot and can roll back the Git checkout", () => {
  assert.match(refresh, /check-staging-candidate-mapped-worktree\.sh/);
  assert.match(refresh, /uploads-preserved/);
  assert.match(refresh, /exactly 30 files/);
  assert.match(refresh, /diff -qr -- "\$source" "\$PRESERVED_UPLOADS"/);
  assert.match(refresh, /rm -- "\$CANDIDATE_UPLOADS"/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" reset --hard "\$target_head"/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" reset --hard "\$old_head"/);
  assert.match(refresh, /ln -s "\$LIVE_UPLOADS" "\$source"/);
  assert.match(refresh, /CANDIDATE_BACKEND_ROLLBACK=PASS/);
  assert.match(refresh, /git -C "\$CANDIDATE_ROOT" update-ref -d "\$bundle_ref"/);
  assert.match(refresh, /systemctl show "\$SERVICE" --property=MainPID/);
  assert.match(refresh, /candidate-refresh-nginx-inspection-after/);
  assert.match(refresh, /Nginx frontend root changed during Candidate refresh/);
  assert.match(refresh, /candidate-source-update\.bundle/);
  assert.match(refresh, /previous-vite\.config\.js/);
  assert.match(refresh, /NO_API_RESTART=PASS; NO_NGINX_RELOAD=PASS; NO_DATABASE_WRITE=PASS/);
});

test("refresh does not touch the live service, Nginx configuration, database, or Production", () => {
  assert.match(refresh, /STAGING_NGINX_SERVER_NAME=staging\.persoona\.ir/);
  assert.match(refresh, /root \$LIVE_ROOT\/front-end\/dist/);
  assert.match(refresh, /the active API process is not running from the old Live Staging backend/);
  assert.doesNotMatch(refresh, /systemctl\s+(?:restart|reload|start|stop)/);
  assert.doesNotMatch(refresh, /nginx\s+-s\s+reload|nginx\s+-t|sed\s+-i.*nginx/);
  assert.doesNotMatch(refresh, /prisma\s+migrate|prisma\s+db\s+push|dropdb|createdb|psql\s/);
  assert.doesNotMatch(refresh, /\/var\/www\/persoona(\/|[" ]|$)/);
  assert.doesNotMatch(refresh, /persoona-api\.service/);
});

test("Candidate runtime workflow uses a one-time exact-marker bundle refresh before read-only diagnostics", () => {
  assert.match(workflow, /fetch-depth:\s*350/);
  assert.match(workflow, /STAGING_CANDIDATE_BACKEND_REFRESH_TRIGGER:/);
  assert.match(workflow, /RUN-STAGING-CANDIDATE-BACKEND-REFRESH/);
  assert.match(workflow, /git bundle create/);
  assert.match(workflow, /git bundle verify/);
  assert.match(workflow, /refs\/heads\/persoona-staging-refresh/);
  assert.match(workflow, /candidate-source-update\.bundle/);
  assert.doesNotMatch(workflow, /\\\\\$\\{ssh_options/);
  assert.doesNotMatch(workflow, /\\\\\$\\{PIPESTATUS/);
  assert.match(workflow, /candidate_refresh_status=\$\{PIPESTATUS\[0\]\}/);
  assert.match(workflow, /git show-ref --verify --quiet "\$candidate_bundle_ref"/);
  assert.match(workflow, /refresh-staging-candidate-backend\.sh/);
  assert.ok(
    workflow.indexOf("RUN-STAGING-CANDIDATE-BACKEND-REFRESH") <
    workflow.indexOf("<<'REMOTE_DIAGNOSTICS'"),
    "Candidate source refresh must finish before exact-head runtime diagnostics."
  );
  assert.match(workflow, /STAGING_APP_DIR=\/var\/www\/persoona-staging-candidate/);
  assert.match(workflow, /STAGING_EXPECT_PROCESS_CWD_INSIDE=false/);
  assert.doesNotMatch(workflow, /git\s+(?:reset|clean|checkout|switch)\b/i);
});
