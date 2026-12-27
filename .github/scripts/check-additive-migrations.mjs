import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PRODUCTION_MIGRATION_BASELINE =
  "657a7ad95faf0d0cdc26d3b336db054b0a0ab277";
export const BASELINE_MANIFEST_PATH = ".github/migration-baseline.json";
export const EXPECTED_BASELINE_MANIFEST_BLOB_SHA =
  "6c25c6eb3aa050b4bfc34f4e95ff41398d9906fa";
export const MIGRATION_DIRECTORY = "back-end/prisma/migrations";

const maskSqlCommentsStringsAndIdentifiers = (sql) => {
  const output = sql.split("");
  let state = "normal";
  let blockDepth = 0;
  let dollarTag = "";

  const mask = (index, replacement = " ") => {
    if (output[index] !== "\n" && output[index] !== "\r") {
      output[index] = replacement;
    }
  };

  for (let i = 0; i < sql.length; i += 1) {
    const current = sql[i];
    const next = sql[i + 1];

    if (state === "line-comment") {
      mask(i);
      if (current === "\n") state = "normal";
      continue;
    }

    if (state === "block-comment") {
      if (current === "/" && next === "*") {
        mask(i); mask(i + 1); blockDepth += 1; i += 1;
      } else if (current === "*" && next === "/") {
        mask(i); mask(i + 1); blockDepth -= 1; i += 1;
        if (blockDepth === 0) state = "normal";
      } else {
        mask(i);
      }
      continue;
    }

    if (state === "single-quoted-string") {
      if (current === "\\" && i + 1 < sql.length) {
        mask(i); mask(i + 1); i += 1;
      } else if (current === "'" && next === "'") {
        mask(i); mask(i + 1); i += 1;
      } else {
        mask(i);
        if (current === "'") state = "normal";
      }
      continue;
    }

    if (state === "dollar-quoted-string") {
      if (sql.startsWith(dollarTag, i)) {
        for (let j = 0; j < dollarTag.length; j += 1) mask(i + j);
        i += dollarTag.length - 1;
        state = "normal";
      } else {
        mask(i);
      }
      continue;
    }

    if (state === "quoted-identifier") {
      if (current === '"' && next === '"') {
        mask(i); mask(i + 1); i += 1;
      } else {
        mask(i);
        if (current === '"') state = "normal";
      }
      continue;
    }

    if (current === "-" && next === "-") {
      mask(i); mask(i + 1); i += 1; state = "line-comment"; continue;
    }

    if (current === "/" && next === "*") {
      mask(i); mask(i + 1); i += 1; blockDepth = 1; state = "block-comment"; continue;
    }

    if (current === "'") {
      mask(i); state = "single-quoted-string"; continue;
    }

    if (current === '"') {
      mask(i, "I"); state = "quoted-identifier"; continue;
    }

    if (current === "$") {
      const match = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (match) {
        dollarTag = match[0];
        for (let j = 0; j < dollarTag.length; j += 1) mask(i + j);
        i += dollarTag.length - 1;
        state = "dollar-quoted-string";
      }
    }
  }

  return output.join("");
};

export const inspectMigrationSql = (sql) => {
  const code = maskSqlCommentsStringsAndIdentifiers(sql);
  const violations = [];

  const checks = [
    {
      code: "DROP_OPERATION",
      description: "DROP operations require a separately reviewed migration plan",
      pattern: /\bDROP\s+(?:TABLE|COLUMN|INDEX|CONSTRAINT|SCHEMA|TYPE|DATABASE|SEQUENCE|VIEW|MATERIALIZED\s+VIEW|FUNCTION|PROCEDURE|TRIGGER|POLICY|OWNED|EXTENSION)\b/i,
    },
    {
      code: "TRUNCATE",
      description: "TRUNCATE can remove existing customer or financial data",
      pattern: /\bTRUNCATE\b/i,
    },
    {
      code: "DELETE_ROWS",
      description: "DELETE FROM is not permitted in an unreviewed additive migration",
      pattern: /\bDELETE\s+FROM\b/i,
    },
    {
      code: "UPDATE_ROWS",
      description: "UPDATE statements require a separately reviewed data-migration plan",
      pattern: /\bUPDATE\b[\s\S]{0,180}\bSET\b/i,
    },
    {
      code: "COLUMN_TYPE_REWRITE",
      description: "Changing an existing column type may rewrite or lock a production table",
      pattern: /\bALTER\s+TABLE\b[\s\S]*?\bALTER\s+COLUMN\b[\s\S]*?\b(?:TYPE|SET\s+DATA\s+TYPE)\b/i,
    },
    {
      code: "SET_NOT_NULL",
      description: "Setting an existing column NOT NULL requires a separately reviewed validation/lock plan",
      pattern: /\bALTER\s+TABLE\b[\s\S]*?\bALTER\s+COLUMN\b[\s\S]*?\bSET\s+NOT\s+NULL\b/i,
    },
    {
      code: "NOT_NULL_WITHOUT_DEFAULT",
      description: "Adding a NOT NULL column without a default can fail on populated tables",
      pattern: /\bALTER\s+TABLE\b[\s\S]*?\bADD\s+(?:COLUMN\s+)?(?:I|[A-Za-z_][A-Za-z0-9_$]*)\b[\s\S]*?\bNOT\s+NULL\b/i,
      requiresDefault: true,
    },
    {
      code: "REPLACE_EXISTING_OBJECT",
      description: "CREATE OR REPLACE may mutate an existing database object",
      pattern: /\bCREATE\s+OR\s+REPLACE\b/i,
    },
    {
      code: "DYNAMIC_SQL",
      description: "Procedural or dynamic SQL is not statically inspected by this gate",
      pattern: /^\s*DO\b|\bEXECUTE\b/i,
    },
    {
      code: "PROCEDURAL_OBJECT",
      description: "Function/procedure bodies are not statically inspected by this gate",
      pattern: /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b/i,
    },
  ];

  for (const [index, statement] of code.split(";").entries()) {
    for (const check of checks) {
      if (!check.pattern.test(statement)) continue;
      if (
        check.requiresDefault &&
        /\bDEFAULT\b/i.test(statement)
      ) {
        continue;
      }
      violations.push({
        statement: index + 1,
        code: check.code,
        description: check.description,
      });
    }
  }

  return violations;
};

export const validateMigrationSnapshot = ({
  manifest,
  manifestBlobSha,
  currentFiles,
  readFile = readFileSync,
} = {}) => {
  const errors = [];
  const added = [];

  if (manifestBlobSha !== EXPECTED_BASELINE_MANIFEST_BLOB_SHA) {
    return {
      ok: false,
      errors: [
        "Pinned Production migration manifest was modified. Refresh it only after an explicitly verified Production release.",
      ],
      added: [],
    };
  }

  if (manifest?.productionCommit !== PRODUCTION_MIGRATION_BASELINE) {
    errors.push("Migration manifest Production commit does not match the pinned baseline.");
  }

  if (!Array.isArray(manifest?.files) || manifest.files.length === 0) {
    errors.push("Migration manifest has no baseline files.");
    return { ok: false, errors, added };
  }

  const baseline = new Map();
  for (const entry of manifest.files) {
    if (
      !entry ||
      typeof entry.path !== "string" ||
      !entry.path.startsWith(MIGRATION_DIRECTORY + "/") ||
      !/^[a-f0-9]{40}$/.test(entry.sha || "")
    ) {
      errors.push("Invalid entry in pinned migration manifest: " + JSON.stringify(entry));
      continue;
    }

    if (baseline.has(entry.path)) {
      errors.push("Duplicate path in pinned migration manifest: " + entry.path);
      continue;
    }
    baseline.set(entry.path, entry.sha);
  }

  if (errors.length > 0) return { ok: false, errors, added };

  for (const [path, expectedSha] of baseline) {
    const actualSha = currentFiles.get(path);
    if (!actualSha) {
      errors.push("Historical Production migration file is missing: " + path);
    } else if (actualSha !== expectedSha) {
      errors.push(
        "Historical Production migration file was modified: " + path +
        " (expected " + expectedSha + ", found " + actualSha + "). Add a new migration; never edit a deployed migration.",
      );
    }
  }

  for (const path of currentFiles.keys()) {
    if (baseline.has(path)) continue;

    if (!/^back-end\/prisma\/migrations\/\d{14}_[a-z0-9_]+\/migration\.sql$/.test(path)) {
      errors.push("Unexpected file added under migrations: " + path);
      continue;
    }

    let sql;
    try {
      sql = readFile(path, "utf8");
    } catch (error) {
      errors.push("Could not read new migration " + path + ": " + error.message);
      continue;
    }

    for (const violation of inspectMigrationSql(sql)) {
      errors.push(
        path + ": statement " + violation.statement +
        " [" + violation.code + "] " + violation.description,
      );
    }
    added.push(path);
  }

  return { ok: errors.length === 0, errors, added };
};

const parseGitTree = (output) => {
  const files = new Map();

  for (const entry of output.split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    if (tab < 0) throw new Error("Unexpected git ls-tree output.");
    const metadata = entry.slice(0, tab).split(/\s+/);
    const path = entry.slice(tab + 1);
    const [mode, type, sha] = metadata;

    if (type !== "blob" || !/^[a-f0-9]{40}$/.test(sha || "")) {
      throw new Error("Unexpected migration tree entry for " + path);
    }
    files.set(path, sha);
  }

  return files;
};

export const checkMigrationHistory = ({
  head = "HEAD",
  runGit = (args) => execFileSync("git", args, { encoding: "utf8" }),
  readFile = readFileSync,
} = {}) => {
  try {
    const manifestText = readFile(BASELINE_MANIFEST_PATH, "utf8");
    const manifest = JSON.parse(manifestText);
    const manifestBlobSha = runGit(["hash-object", BASELINE_MANIFEST_PATH]).trim();
    const tree = runGit([
      "ls-tree",
      "-r",
      "-z",
      head,
      "--",
      MIGRATION_DIRECTORY,
    ]);
    const currentFiles = parseGitTree(tree);

    return validateMigrationSnapshot({
      manifest,
      manifestBlobSha,
      currentFiles,
      readFile,
    });
  } catch (error) {
    return {
      ok: false,
      errors: ["Could not validate migration snapshot: " + error.message],
      added: [],
    };
  }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkMigrationHistory();

  if (!result.ok) {
    console.error("Migration safety gate FAILED.");
    for (const error of result.errors) console.error("- " + error);
    process.exitCode = 1;
  } else {
    console.log(
      "Migration safety gate PASS against Production commit " +
      PRODUCTION_MIGRATION_BASELINE + ".",
    );
    console.log("Verified " + (result.added.length + 58) + " migration-history files.");
    console.log("Checked " + result.added.length + " new migration SQL file(s):");
    for (const migration of result.added) console.log("- " + migration);
    console.log(
      "This is a static safety gate; it does not prove runtime lock duration or replace Staging acceptance.",
    );
  }
}
