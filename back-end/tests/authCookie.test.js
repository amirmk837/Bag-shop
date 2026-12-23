import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const moduleUrl = new URL("../src/utils/authCookie.js", import.meta.url).href;

function readCookieName(stagingValue) {
  const script = `import { AUTH_COOKIE_NAME } from ${JSON.stringify(moduleUrl)}; console.log(AUTH_COOKIE_NAME);`;
  const env = {
    ...process.env,
    NODE_ENV: "production",
  };
  if (stagingValue === undefined) delete env.STAGING_ENVIRONMENT;
  else env.STAGING_ENVIRONMENT = stagingValue;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("Production keeps the existing authentication cookie name", () => {
  assert.equal(readCookieName(undefined), "auth_token");
  assert.equal(readCookieName("false"), "auth_token");
});

test("Staging uses a __Host-prefixed cookie to prevent parent-domain cookie injection", () => {
  assert.equal(readCookieName("true"), "__Host-staging_auth_token");
  assert.equal(readCookieName("1"), "__Host-staging_auth_token");
});
