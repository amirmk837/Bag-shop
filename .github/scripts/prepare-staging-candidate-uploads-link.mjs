#!/usr/bin/env node
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateBackupManifest } from "./verify-staging-backup.mjs";

const SERVICE="persoona-staging-api.service";
const LIVE="/var/www/persoona-staging/back-end/public/uploads";
const CANDIDATE="/var/www/persoona-staging-candidate/back-end/public/uploads";
const PUBLIC="/var/www/persoona-staging-candidate/back-end/public";
const PRESERVED=path.join(PUBLIC,"uploads-preserved");
const BACKUPS=path.join(os.homedir(),"persoona-staging-backups");

export function compareSnapshots(live,candidate) {
  const l=new Map(live.map(x=>[x.path,x]));
  const c=new Map(candidate.map(x=>[x.path,x]));
  return {
    candidateOnly:candidate.filter(x=>!l.has(x.path)).map(x=>x.path),
    mismatches:candidate.filter(x=>{const y=l.get(x.path);return y&&(x.size!==y.size||x.sha256!==y.sha256);}).map(x=>x.path),
    liveOnly:live.filter(x=>!c.has(x.path)).map(x=>x.path)
  };
}
async function hashFile(p) {
  const h=crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(p)) h.update(chunk);
  return h.digest("hex");
}
async function snapshot(root) {
  const st=fs.lstatSync(root);
  if(!st.isDirectory()||st.isSymbolicLink()) throw new Error("Upload root is not a real directory.");
  const out=[];
  async function walk(dir,rel) {
    for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      const p=path.join(dir,e.name), r=rel?rel+"/"+e.name:e.name, s=fs.lstatSync(p);
      if(s.isSymbolicLink()) throw new Error("Upload tree contains a symbolic link.");
      if(s.isDirectory()) await walk(p,r);
      else if(s.isFile()) out.push({path:r,size:s.size,sha256:await hashFile(p)});
      else throw new Error("Upload tree contains an unsupported file type.");
    }
  }
  await walk(root,""); return out;
}
function run(cmd,args,env=process.env) {
  const r=spawnSync(cmd,args,{encoding:"utf8",env,stdio:["ignore","pipe","ignore"],timeout:30000,maxBuffer:8*1024*1024});
  if(r.error||r.status!==0) throw new Error("Staging mapping verification command failed.");
  return r.stdout||"";
}
function activeCwd() {
  const a=execFileSync("systemctl",["show",SERVICE,"--property=ActiveState","--value"],{encoding:"utf8"}).trim();
  const pid=execFileSync("systemctl",["show",SERVICE,"--property=MainPID","--value"],{encoding:"utf8"}).trim();
  if(a!=="active"||!/^[1-9][0-9]*$/.test(pid)) throw new Error("Staging API is not active.");
  return fs.realpathSync("/proc/"+pid+"/cwd");
}
function backupEvidence() {
  const uid=process.getuid?.(), st=fs.lstatSync(BACKUPS);
  if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==uid||(st.mode&0o777)!==0o700) throw new Error("Private backup root is invalid.");
  const dirs=fs.readdirSync(BACKUPS,{withFileTypes:true})
    .filter(x=>x.isDirectory()&&x.name.startsWith("persoona-staging-backup-"))
    .map(x=>({name:x.name,full:path.join(BACKUPS,x.name),mtime:fs.statSync(path.join(BACKUPS,x.name)).mtimeMs}))
    .sort((a,b)=>b.mtime-a.mtime);
  for(const d of dirs) try {
    const mp=path.join(d.full,"manifest.json"), ep=path.join(d.full,"database-restore-rehearsal.json");
    for(const f of [mp,ep]) {const s=fs.lstatSync(f);if(!s.isFile()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==0o600) throw new Error("Private evidence file invalid.");}
    const m=JSON.parse(fs.readFileSync(mp,"utf8")), e=JSON.parse(fs.readFileSync(ep,"utf8"));
    if(!validateBackupManifest(m,d.name,d.full).ok) throw new Error("Backup manifest invalid.");
    if(e.status!=="PASS"||e.environment!=="STAGING_ONLY"||e.sourceBackupDirectory!==d.name||
       e.stagingDatabase!=="persoona_staging"||e.stagingDatabaseAccess!=="READ_ONLY"||
       e.isolatedRestoreTarget!=="local-postgresql-unix-socket"||e.networkListener!=="disabled"||
       e.postgresMajorVersion!==16||![62,64].includes(e.restoredAppliedMigrations)||
       e.restoredMigrationHistoryVerified!==true||
       e.restoreMigrationAction!==(e.restoredAppliedMigrations===62?"APPLY_TWO_REVIEWED_MIGRATIONS":"VERIFY_ALREADY_MIGRATED")||
       e.sourceCommit!==m.sourceCommit||
       e.temporaryClusterStopped!==true||e.temporaryClusterRemoved!==true) throw new Error("Database restore evidence invalid.");
    return m;
  } catch {}
  throw new Error("Verified Staging backup and database restore evidence are required.");
}
async function main() {
  const who=execFileSync("id",["-un"],{encoding:"utf8"}).trim();
  if(process.getuid?.()===0||who!=="deploy") throw new Error("Must run as non-root Staging deploy.");
  const cwd=activeCwd();
  if(!cwd.startsWith("/var/www/persoona-staging/back-end")||cwd.startsWith("/var/www/persoona-staging-candidate")) throw new Error("Active API is not on old Staging checkout.");
  for(const d of [LIVE,CANDIDATE,PUBLIC]) {const s=fs.lstatSync(d);if(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(d)!==d) throw new Error("Staging path is not a canonical directory.");}
  fs.accessSync(PUBLIC,fs.constants.R_OK|fs.constants.W_OK|fs.constants.X_OK);
  fs.accessSync(LIVE,fs.constants.R_OK|fs.constants.X_OK);
  for(const d of [PUBLIC,LIVE]) if(!run("findmnt",["-n","-o","OPTIONS","--target",d]).trim().split(",").includes("rw")) throw new Error("Required Staging filesystem is not read-write.");
  const manifest=backupEvidence();
  const beforeLive=await snapshot(LIVE), beforeCandidate=await snapshot(CANDIDATE), diff=compareSnapshots(beforeLive,beforeCandidate);
  if(beforeLive.length!==32||beforeCandidate.length!==30||
     beforeLive.length!==manifest.uploads.live.fileCount||beforeCandidate.length!==manifest.uploads.candidate.fileCount||
     diff.candidateOnly.length||diff.mismatches.length||diff.liveOnly.length!==2) throw new Error("Upload inventories differ from verified backup.");
  if(fs.existsSync(PRESERVED)) {const s=fs.lstatSync(PRESERVED);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid?.()||(s.mode&0o777)!==0o700) throw new Error("Preserved directory is not trusted.");}
  else {fs.mkdirSync(PRESERVED,{mode:0o700});fs.chmodSync(PRESERVED,0o700);}
  const stamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"")+"-"+crypto.randomBytes(3).toString("hex");
  const runDir=path.join(PRESERVED,stamp), saved=path.join(runDir,"uploads");
  fs.mkdirSync(runDir,{mode:0o700});fs.chmodSync(runDir,0o700);
  if(fs.statSync(CANDIDATE).dev!==fs.statSync(runDir).dev){fs.rmdirSync(runDir);throw new Error("Atomic preservation would cross filesystems.");}
  let moved=false,linked=false,ok=false;
  try {
    fs.renameSync(CANDIDATE,saved); moved=true;
    if(JSON.stringify(beforeCandidate)!==JSON.stringify(await snapshot(saved))) throw new Error("Preserved Candidate content changed.");
    fs.symlinkSync(LIVE,CANDIDATE,"dir"); linked=true;
    const link=fs.lstatSync(CANDIDATE);
    if(!link.isSymbolicLink()||fs.readlinkSync(CANDIDATE)!==LIVE||fs.realpathSync(CANDIDATE)!==LIVE) throw new Error("Candidate symlink target mismatch.");
    const a=fs.statSync(CANDIDATE),b=fs.statSync(LIVE);
    if(a.dev!==b.dev||a.ino!==b.ino) throw new Error("Candidate and Live do not share the same directory inode.");
    if(JSON.stringify(beforeLive)!==JSON.stringify(await snapshot(LIVE))||
       JSON.stringify(beforeCandidate)!==JSON.stringify(await snapshot(saved))) throw new Error("Source content changed during mapping.");
    const helper=path.join(path.dirname(fileURLToPath(import.meta.url)),"inspect-staging-upload-mapping.sh");
    const report=run("bash",[helper],{
      ...process.env,
      STAGING_LIVE_UPLOAD_ROOT:LIVE,
      STAGING_CANDIDATE_UPLOAD_ROOT:CANDIDATE,
      STAGING_SERVICE_USER:"deploy"
    });
    if(!report.includes("SAME UNDERLYING DIRECTORY")||!/Candidate root symlink:\s+yes/.test(report)||!report.includes("Permission result: PASS")) throw new Error("Independent upload mapping inspection failed.");
    ok=true;
    console.log("CANDIDATE_UPLOAD_MAPPING=PASS");
    console.log("CANDIDATE_UPLOAD_SYMLINK=PASS");
    console.log("PRESERVED_CANDIDATE_UPLOADS=PASS; files=30");
    console.log("LIVE_ONLY_FILES_PRESERVED=2");
    console.log("PRESERVED_CANDIDATE_DIRECTORY="+stamp);
    console.log("UPLOAD_SOURCE_CONTENTS_UNCHANGED=PASS");
    console.log("MAPPING_INSPECTOR=PASS");
  } finally {
    if(!ok) {
      let rolled=true;
      if(linked) try {const s=fs.lstatSync(CANDIDATE);if(s.isSymbolicLink()&&fs.readlinkSync(CANDIDATE)===LIVE) fs.unlinkSync(CANDIDATE);else rolled=false;} catch {rolled=false;}
      if(moved&&rolled) try {if(!fs.existsSync(CANDIDATE)&&fs.existsSync(saved)) fs.renameSync(saved,CANDIDATE);else rolled=false;} catch {rolled=false;}
      if(rolled){try{fs.rmdirSync(runDir);}catch{} console.log("CANDIDATE_UPLOAD_MAPPING_ROLLBACK=PASS");}
      else console.error("CANDIDATE_UPLOAD_MAPPING_ROLLBACK=BLOCKED; preserved Candidate data retained.");
    }
  }
}
const invoked=process.argv[1]?path.resolve(process.argv[1]):"";
if(invoked===fileURLToPath(import.meta.url)) {
  try{await main();}catch{console.error("CANDIDATE_UPLOAD_MAPPING=FAILED; Live upload contents were not intentionally changed.");process.exitCode=1;}
}
