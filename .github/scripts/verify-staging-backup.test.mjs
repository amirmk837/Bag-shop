import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateBackupManifest, sameFileSnapshot, resolveCandidateArchiveSource } from "./verify-staging-backup.mjs";

const sourceCommit = "32d49efb9f7eb5a70523392ebd5175681800e66e";
const backupDirectory = "/home/deploy/persoona-staging-backups/persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389";
const fileNames = [
  "staging-database.dump",
  "staging-database-restore-list.txt",
  "live-uploads.tar.gz",
  "candidate-uploads.tar.gz",
  "staging-api-systemd-unit.txt",
  "nginx-effective-config.txt"
];

function makeManifest() {
  const files = Object.fromEntries(fileNames.map(name=>[name,{bytes:100,sha256:"a".repeat(64)}]));
  return {
    environment:"STAGING_ONLY",
    sourceCommit,
    release:{
      sourceCommit,
      immutable:true,
      releaseRoot:"/var/www/persoona-staging-releases/"+sourceCommit,
      backendRoot:"/var/www/persoona-staging-releases/"+sourceCommit+"/back-end",
      frontendDistRoot:"/var/www/persoona-staging-releases/"+sourceCommit+"/front-end/dist"
    },
    location:backupDirectory,
    database:{
      name:"persoona_staging",
      roleIdentityVerified:true,
      hostIdentityIndependentlyPinned:true,
      restoreListEntries:304,
      serviceRoleCanCreateDatabase:false,
      restoreRehearsal:"BLOCKED — the Staging application role lacks CREATEDB"
    },
    rollbackConfiguration:{
      systemdUnitSnapshot:"PASS",
      nginxEffectiveConfigurationSnapshot:"PASS"
    },
    uploads:{
      liveSnapshotStable:true,
      candidateSnapshotStable:true,
      live:{fileCount:32,archive:files["live-uploads.tar.gz"]},
      candidate:{fileCount:30,archive:files["candidate-uploads.tar.gz"]}
    },
    files
  };
}

test("accepts a complete Staging-only private backup manifest",()=>{
  const result=validateBackupManifest(
    makeManifest(),
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  );
  assert.equal(result.ok,true);
});

test("rejects backup manifests that are not tied to the exact immutable release",()=>{
  const missing=makeManifest();
  delete missing.release;
  assert.equal(validateBackupManifest(
    missing,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);

  const changed=makeManifest();
  changed.release.sourceCommit="f".repeat(40);
  assert.equal(validateBackupManifest(
    changed,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);
});

test("rejects non-Staging environment and production database metadata",()=>{
  const manifest=makeManifest();
  manifest.environment="PRODUCTION";
  assert.equal(validateBackupManifest(
    manifest,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);
  const production=makeManifest();
  production.database.name="persoona";
  assert.equal(validateBackupManifest(
    production,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);
});

test("rejects a manifest with missing files, bad checksums, or unsafe directory names",()=>{
  const missing=makeManifest();
  delete missing.files["live-uploads.tar.gz"];
  assert.equal(validateBackupManifest(
    missing,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);

  const corrupt=makeManifest();
  corrupt.files["staging-database.dump"].sha256="not-a-hash";
  assert.equal(validateBackupManifest(
    corrupt,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);

  const unsafe=makeManifest();
  assert.equal(validateBackupManifest(unsafe,"unexpected-name",backupDirectory).ok,false);
});

test("rejects a backup manifest that implies an unverified restore",()=>{
  const manifest=makeManifest();
  manifest.database.serviceRoleCanCreateDatabase=true;
  manifest.database.restoreRehearsal="NOT_RUN";
  assert.equal(validateBackupManifest(
    manifest,
    "persoona-staging-backup-20261227T235638Z-32d49efb9f7e-e2e389",
    backupDirectory
  ).ok,false);
});

test("upload restore rehearsal comparison checks exact relative paths, sizes, and hashes",()=>{
  const expected=[
    {path:"products/11.webp",size:64,sha256:"a".repeat(64)},
    {path:"banners/home.webp",size:128,sha256:"b".repeat(64)}
  ];
  assert.equal(sameFileSnapshot(expected,structuredClone(expected)),true);
  assert.equal(sameFileSnapshot(expected,[...expected].reverse()),false);
  assert.equal(sameFileSnapshot(expected,[
    {path:"products/11.webp",size:64,sha256:"a".repeat(64)},
    {path:"banners/home.webp",size:127,sha256:"b".repeat(64)}
  ]),false);
});


test("selects the preserved Candidate upload directory after mapping to Live Staging",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"persoona-candidate-archive-source-"));
  try{
    const live=path.join(root,"live","uploads");
    const candidate=path.join(root,"candidate","uploads");
    const preserved=path.join(root,"candidate","uploads-preserved");
    const snapshot=path.join(preserved,"20261228T140058Z-5774a6","uploads");
    fs.mkdirSync(live,{recursive:true});
    fs.mkdirSync(snapshot,{recursive:true});
    fs.writeFileSync(path.join(snapshot,"one.webp"),"preserved");
    fs.symlinkSync(live,candidate,"dir");
    const resolved=resolveCandidateArchiveSource(candidate,live,preserved);
    assert.deepEqual(resolved,{sourceRoot:snapshot,kind:"preserved-candidate-directory"});
  }finally{
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test("rejects unexpected Candidate symlink targets and ambiguous preservation roots",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"persoona-candidate-archive-invalid-"));
  try{
    const live=path.join(root,"live","uploads");
    const other=path.join(root,"other","uploads");
    const candidate=path.join(root,"candidate","uploads");
    const preserved=path.join(root,"candidate","uploads-preserved");
    fs.mkdirSync(live,{recursive:true});
    fs.mkdirSync(other,{recursive:true});
    fs.mkdirSync(path.join(preserved,"20261228T140058Z-5774a6","uploads"),{recursive:true});
    fs.mkdirSync(path.join(preserved,"20261228T140059Z-5774a6","uploads"),{recursive:true});
    fs.symlinkSync(other,candidate,"dir");
    assert.throws(()=>resolveCandidateArchiveSource(candidate,live,preserved));
    fs.unlinkSync(candidate);
    fs.symlinkSync(live,candidate,"dir");
    assert.throws(()=>resolveCandidateArchiveSource(candidate,live,preserved));
  }finally{
    fs.rmSync(root,{recursive:true,force:true});
  }
});

test("uses a real Candidate uploads directory before persistent mapping",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"persoona-candidate-archive-normal-"));
  try{
    const live=path.join(root,"live","uploads");
    const candidate=path.join(root,"candidate","uploads");
    const preserved=path.join(root,"candidate","uploads-preserved");
    fs.mkdirSync(live,{recursive:true});
    fs.mkdirSync(candidate,{recursive:true});
    assert.deepEqual(resolveCandidateArchiveSource(candidate,live,preserved),{
      sourceRoot:candidate,kind:"candidate-directory"
    });
  }finally{
    fs.rmSync(root,{recursive:true,force:true});
  }
});
