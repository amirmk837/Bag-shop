import assert from "node:assert/strict";
import test from "node:test";
import { isPaymentVerificationSnapshotValid } from "../src/services/paymentVerification.rules.js";

const snapshot = {
  id: 21,
  orderId: 88,
  authority: "A000000000000000000000000000000001",
  amountRial: 1250000,
  merchantIdSnapshot: "11111111-2222-4333-8444-555555555555",
};

test("accepts an unchanged gateway verification snapshot", () => {
  assert.equal(isPaymentVerificationSnapshotValid(snapshot, { ...snapshot }), true);
});

test("rejects a changed payment id, order, authority, amount or merchant", () => {
  const mutations = [
    { id: 22 },
    { orderId: 89 },
    { authority: "A000000000000000000000000000000002" },
    { amountRial: 1250001 },
    { merchantIdSnapshot: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" },
  ];
  for (const mutation of mutations) {
    assert.equal(
      isPaymentVerificationSnapshotValid(snapshot, { ...snapshot, ...mutation }),
      false,
    );
  }
});

test("rejects missing or incomplete snapshots", () => {
  assert.equal(isPaymentVerificationSnapshotValid(null, snapshot), false);
  assert.equal(isPaymentVerificationSnapshotValid(snapshot, null), false);
  assert.equal(isPaymentVerificationSnapshotValid(snapshot, { ...snapshot, id: undefined }), false);
});
