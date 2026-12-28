import fs from "node:fs";
import crypto from "node:crypto";

const noFollow = fs.constants.O_NOFOLLOW;
const directoryOnly = fs.constants.O_DIRECTORY;
const requiredUid = () => {
  const uid = process.getuid?.();
  if (!Number.isInteger(uid) || uid < 0) throw new Error("A Unix process owner is required.");
  return BigInt(uid);
};

const statMode = (stat) => stat.mode & 0o777n;

function openFlags(base, extra = 0) {
  if (!Number.isInteger(noFollow) || noFollow === 0) {
    throw new Error("This platform does not support O_NOFOLLOW.");
  }
  return base | noFollow | extra;
}

function assertOwnerAndMode(stat, { expectedUid, expectedMode, expectedSize, maxBytes } = {}) {
  if (!stat.isFile() || stat.uid !== BigInt(expectedUid ?? requiredUid())) {
    throw new Error("Private file type or ownership is invalid.");
  }
  if (expectedMode !== undefined && statMode(stat) !== BigInt(expectedMode)) {
    throw new Error("Private file permissions are invalid.");
  }
  if (stat.nlink !== 1n) throw new Error("Private file hard links are not allowed.");
  if (expectedSize !== undefined && stat.size !== BigInt(expectedSize)) {
    throw new Error("Private file size does not match the expected value.");
  }
  if (maxBytes !== undefined && stat.size > BigInt(maxBytes)) {
    throw new Error("Private file exceeds the allowed size.");
  }
}

function sameFileSnapshot(before, after) {
  return before.dev === after.dev &&
    before.ino === after.ino &&
    before.uid === after.uid &&
    before.gid === after.gid &&
    before.mode === after.mode &&
    before.nlink === after.nlink &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs;
}

export function readPrivateRegularFile(filePath, {
  expectedUid = requiredUid(),
  expectedMode = 0o600,
  maxBytes = 1024 * 1024
} = {}) {
  const fd = fs.openSync(filePath, openFlags(fs.constants.O_RDONLY));
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    assertOwnerAndMode(before, { expectedUid, expectedMode, maxBytes });
    const data = fs.readFileSync(fd);
    const after = fs.fstatSync(fd, { bigint: true });
    if (!sameFileSnapshot(before, after) || BigInt(data.length) !== before.size) {
      throw new Error("Private file changed while it was being read.");
    }
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

export function hashPrivateRegularFile(filePath, {
  expectedUid = requiredUid(),
  expectedMode = 0o600,
  expectedSize
} = {}) {
  const fd = fs.openSync(filePath, openFlags(fs.constants.O_RDONLY));
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    assertOwnerAndMode(before, { expectedUid, expectedMode, expectedSize });
    const hash = crypto.createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let totalBytes = 0n;
    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      totalBytes += BigInt(bytesRead);
      hash.update(buffer.subarray(0, bytesRead));
    }
    const after = fs.fstatSync(fd, { bigint: true });
    if (!sameFileSnapshot(before, after) || totalBytes !== before.size) {
      throw new Error("Private file changed while its checksum was being calculated.");
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

export function assertPrivateDirectory(directoryPath, {
  expectedUid = requiredUid(),
  expectedMode = 0o700
} = {}) {
  if (!Number.isInteger(directoryOnly) || directoryOnly === 0) {
    throw new Error("This platform does not support O_DIRECTORY.");
  }
  const fd = fs.openSync(directoryPath, openFlags(fs.constants.O_RDONLY, directoryOnly));
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isDirectory() ||
        before.uid !== BigInt(expectedUid) ||
        statMode(before) !== BigInt(expectedMode)) {
      throw new Error("Private directory ownership, type or permissions are invalid.");
    }
    const after = fs.fstatSync(fd, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino ||
        before.uid !== after.uid || before.mode !== after.mode ||
        before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      throw new Error("Private directory changed while it was being checked.");
    }
    return {
      uid: Number(before.uid),
      mode: Number(statMode(before)),
      mtimeMs: Number(before.mtimeNs) / 1e6
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function writeNewPrivateFile(filePath, content, {
  expectedUid = requiredUid(),
  mode = 0o600
} = {}) {
  const flags = openFlags(fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL);
  const fd = fs.openSync(filePath, flags, mode);
  try {
    fs.fchmodSync(fd, mode);
    const before = fs.fstatSync(fd, { bigint: true });
    assertOwnerAndMode(before, { expectedUid, expectedMode: mode });
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
    let offset = 0;
    while (offset < data.length) {
      offset += fs.writeSync(fd, data, offset, data.length - offset);
    }
    fs.fsyncSync(fd);
    const after = fs.fstatSync(fd, { bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino ||
        before.uid !== after.uid || before.mode !== after.mode ||
        after.nlink !== 1n || after.size !== BigInt(data.length)) {
      throw new Error("New private file could not be verified after writing.");
    }
  } finally {
    fs.closeSync(fd);
  }
}
