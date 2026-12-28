import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compareSnapshots } from "./prepare-staging-candidate-uploads-link.mjs";

test("Candidate uploads must be an identical subset of the existing Live Staging store", () => {
  const live = [
    {path:"products/11.webp",size:20,sha256:"a".repeat(64)},
    {path:"site/footer.webp",size:30,sha256:"b".repeat(64)},
    {path:"site/extra.webp",size:40,sha256:"c".repeat(64)}
  ];
  assert.deepEqual(compareSnapshots(live,live.slice(0,2)),{
    candidateOnly:[],
    mismatches:[],
    liveOnly:["site/extra.webp"]
  });
});

test("Candidate upload mapping blocks candidate-only content and changed hashes", () => {
  const live=[{path:"products/11.webp",size:20,sha256:"a".repeat(64)}];
  assert.deepEqual(
    compareSnapshots(live,[{path:"products/other.webp",size:20,sha256:"a".repeat(64)}]).candidateOnly,
    ["products/other.webp"]
  );
  assert.deepEqual(
    compareSnapshots(live,[{path:"products/11.webp",size:21,sha256:"a".repeat(64)}]).mismatches,
    ["products/11.webp"]
  );
});

test("Candidate mapping requires verified Staging backup and preserves the original Candidate directory", () => {
  const script=fs.readFileSync(path.resolve(process.cwd(),".github/scripts/prepare-staging-candidate-uploads-link.mjs"),"utf8");
  assert.match(script,/\/var\/www\/persoona-staging\/back-end\/public\/uploads/);
  assert.match(script,/\/var\/www\/persoona-staging-candidate\/back-end\/public\/uploads/);
  assert.match(script,/database-restore-rehearsal\.json/);
  assert.match(script,/fs\.renameSync\(CANDIDATE,preservedUploadRoot\)/);
  assert.match(script,/fs\.symlinkSync\(LIVE,CANDIDATE/);
  assert.match(script,/fs\.unlinkSync\(CANDIDATE\)/);
  assert.match(script,/SAME UNDERLYING DIRECTORY/);
  assert.match(script,/Candidate root symlink:/);
  assert.match(script,/Permission result: PASS/);
  assert.doesNotMatch(script,/\/var\/www\/persoona\/|rmSync|systemctl["\s,]+(?:restart|stop|start|reload)/i);
});
