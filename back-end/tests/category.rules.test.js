import test from "node:test";
import assert from "node:assert/strict";
import { getCategoryDeletionPlan } from "../src/utils/category.rules.js";

test("blocks deletion of a category that still has child categories", () => {
  assert.throws(
    () => getCategoryDeletionPlan({ categoryId: 1, childCount: 2, productCount: 0 }),
    (error) => error.code === "CATEGORY_HAS_CHILDREN",
  );
});

test("requires a destination before deleting a category that has products", () => {
  assert.throws(
    () => getCategoryDeletionPlan({ categoryId: 1, productCount: 3 }),
    (error) => error.code === "CATEGORY_REASSIGN_REQUIRED" && error.productCount === 3,
  );
});

test("rejects moving products into the category being deleted", () => {
  assert.throws(
    () => getCategoryDeletionPlan({ categoryId: 4, productCount: 1, moveProductsTo: 4 }),
    (error) => error.code === "CATEGORY_REASSIGN_REQUIRED",
  );
});

test("allows a safe move plan to an existing destination id", () => {
  assert.deepEqual(
    getCategoryDeletionPlan({ categoryId: 4, productCount: 2, moveProductsTo: "9" }),
    { moveProductsTo: 9 },
  );
});

test("allows deletion when the category is empty and has no children", () => {
  assert.deepEqual(
    getCategoryDeletionPlan({ categoryId: 4, productCount: 0, childCount: 0 }),
    { moveProductsTo: null },
  );
});
