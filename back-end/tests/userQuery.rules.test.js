import assert from "node:assert/strict";
import test from "node:test";
import { buildUserSearchPattern } from "../src/utils/userQuery.rules.js";

test("trims customer search and wraps it for partial matching", () => {
  assert.equal(buildUserSearchPattern("  Amir  "), "%Amir%");
});

test("treats SQL LIKE wildcard characters as literal input", () => {
  assert.equal(buildUserSearchPattern("%_\\admin"), "%\\%\\_\\\\admin%");
});

test("bounds customer search input to 100 characters", () => {
  assert.equal(buildUserSearchPattern("x".repeat(150)), `%${"x".repeat(100)}%`);
});
