import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PRODUCTION_MIGRATION_BASELINE =
  "657a7ad95faf0d0cdc26d3b336db054b0a0ab277";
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
        mask(i);
        mask(i + 1);
        blockDepth += 1;
        i += 1;
      } else if (current === "*" && next === "/") {
        mask(i);
        mask(i + 1);
        blockDepth -= 1;
        i += 1;
        if (blockDepth === 0) state = "normal";
      } else {
        mask(i);
      }
      continue;
    }

    if (state === "single-quoted-string") {
      if (current === "\\" && i + 1 < sql.length) {
        mask(i);
        mask(i + 1);
        i += 1;
      } else if (current === "'" && next === "'") {
        mask(i);
        mask(i + 1);
        i += 1;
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
        mask(i);
        mask(i + 1);
        i += 1;
      } else {
        mask(i);
        if (current === '"') state = "normal";
      }
      continue;
    }

    if (current === "-" && next === "-") {
      mask(i);
      mask(i + 1);
      i += 1;
      state = "line-comment";
      continue;
    }

    if (current === "/" && next === "*") {
      mask(i);
      mask(i + 1);
      i += 1;
      blockDepth = 1;
      state = "block-comment";
      continue;
    }

    if (current === "'") {
      mask(i);
      state = "single-quoted-string";
      continue;
    }

    if (current === '"') {
      mask(i, "I");
      state = "quoted-identifier";
      continue;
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
      code: "REPLACE_EXISTING_OBJECT",
      description: "CREATE OR REPLACE may mutate an existing database object",
      pattern: /\bCREATE\s+OR\s+REPLACE\b/i,
    },
    {
      code: "DYNAMIC_SQL",
      description: "Dynamic/procedural SQL is not statically inspected by this gate",
      pattern: /\b(?:DO\s+I|EXECUTE)\b/i,
    },
  ];

  for (const [index, statement] of code.split(";").entries()) {
    for (const check of checks) {
      if (check.pattern.test(statement)) {
        violations.push({
          statement: index + 1,
          code: check.code,
          description: check.description,
        });
      }
    }

    if (
      /\bALTER\s+TABLE\b[\s\S]*?\bADD\s+(?:COLUMN\s+)?I\b[\s\S]*?\bNOT\s+NULL\b/i.test(statement) &&
      !/\bDEFAULT\b/i.test(statement)
    ) {
      violations.push({
        statement: index + 1,
        code: "NOT_NULL_WITHOUT_DEFAULT",
        description: "Adding a NOT NULL column without a default can fail on populated tables",
      });
    }
  }

  return violations;
};

const parseNameStatus = (output) => {
  const fields = output.split("\0").filter(Boolean);
  const entries = [];

  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    if (status.startsWith("R") || status.startsWith("C")) {
      entries.push({
        status,
        previousPath: fields[index++],
        path: fields[index++],
      });
    } else {
      entries.push({ status, path: fields[index++] });
    }
  }

  return entries;
};

export const checkMigrationHistory = ({
  baseline = PRODUCTION_MIGRATION_BASELINE,
  head = "HEAD",
  runGit = (args) => execFileSync("git", args, { encoding: "utf8" }),
  readFile = readFileSync,
} = {}) => {
  try {
    runGit(["merge-base", "--is-ancestor", baseline, head]);
  } catch {
    return {
      ok: false,
      errors: [
        "Production migration baseline " + baseline +
        " is not an ancestor of " + head +
        "; refresh it only after a verified Production release.",
      ],
      added: [],
    };
  }

  let entries;
  try {
    entries = parseNameStatus(
      runGit([
        "diff",
        "--name-status",
        "-z",
        "--find-renames=100%",
        baseline + "..." + head,
        "--",
        MIGRATION_DIRECTORY,
      ]),
    );
  } catch (error) {
    return {
      ok: false,
      errors: ["Could not compare migration history: " + error.message],
      added: [],
    };
  }

  const errors = [];
  const added = [];

  for (const entry of entries) {
    if (entry.status !== "A") {
      errors.push(
        "Historical migration file changed (" + entry.status + "): " +
        entry.path + ". Add a new migration; never edit, rename or delete a deployed migration.",
      );
      continue;
    }

    if (!/^back-end\/prisma\/migrations\/\d{14}_[a-z0-9_]+\/migration\.sql$/.test(entry.path)) {
      errors.push("Unexpected file added under migrations: " + entry.path);
      continue;
    }

    let sql;
    try {
      sql = readFile(entry.path, "utf8");
    } catch (error) {
      errors.push("Could not read new migration " + entry.path + ": " + error.message);
      continue;
    }

    for (const violation of inspectMigrationSql(sql)) {
      errors.push(
        entry.path + ": statement " + violation.statement +
        " [" + violation.code + "] " + violation.description,
      );
    }
    added.push(entry.path);
  }

  return { ok: errors.length === 0, errors, added };
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkMigrationHistory();

  if (!result.ok) {
    console.error("Migration safety gate FAILED.");
    for (const error of result.errors) console.error("- " + error);
    process.exitCode = 1;
  } else {
    console.log(
      "Migration safety gate PASS against Production baseline " +
      PRODUCTION_MIGRATION_BASELINE + ".",
    );
    console.log("Checked " + result.added.length + " new migration file(s):");
    for (const migration of result.added) console.log("- " + migration);
    console.log(
      "Note: this is a conservative static SQL gate; it does not prove runtime lock duration or replace Staging acceptance.",
    );
  }
}
