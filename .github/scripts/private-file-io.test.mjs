import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertPrivateDirectory,
  hashPrivateRegularFile,
  readPrivateRegularFile,
  writeNewPrivateFile
} from "./private-file-io.mjs";

function withPrivateDirectory(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "persoona-private-io-"));
  fs.chmodSync(root, 0o700);
  try {
    callback(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("private file helpers read and hash an owned 0600 regular file", () => {
  withPrivateDirectory((root) => {
    const file = path.join(root, "evidence.json");
    writeNewPrivateFile(file, "{\"status\":\"PASS\"}\n");
    assert.equal(readPrivateRegularFile(file).toString("utf8"), "{\"status\":\"PASS\"}\n");
    assert.match(hashPrivateRegularFile(file), /^[a-f0-9]{64}$/);
    const directory = assertPrivateDirectory(root);
    assert.equal(directory.uid, process.getuid());
    assert.equal(directory.mode, 0o700);
    assert.equal(typeof directory.mtimeMs, "number");
  });
});

test("private file readers reject symlinks, hard links and oversized inputs", () => {
  withPrivateDirectory((root) => {
    const target = path.join(root, "target.json");
    writeNewPrivateFile(target, "{}");
    const symlink = path.join(root, "symlink.json");
    const hardlink = path.join(root, "hardlink.json");
    fs.symlinkSync(target, symlink);
    fs.linkSync(target, hardlink);
    assert.throws(() => readPrivateRegularFile(symlink));
    assert.throws(() => readPrivateRegularFile(hardlink));
    assert.throws(() => readPrivateRegularFile(target, { maxBytes: 1 }));
  });
});

test("exclusive private writes never replace an existing file", () => {
  withPrivateDirectory((root) => {
    const file = path.join(root, "evidence.json");
    writeNewPrivateFile(file, "first");
    assert.throws(() => writeNewPrivateFile(file, "second"), { code: "EEXIST" });
    assert.equal(readPrivateRegularFile(file).toString("utf8"), "first");
  });
});
