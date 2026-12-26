import assert from "node:assert/strict";
import test from "node:test";
import { getPaymentVerificationDecision } from "../src/services/paymentCallback.rules.js";

test("accepts successful verification code 100 with a reference id", () => {
  assert.deepEqual(getPaymentVerificationDecision({ code: 100, refId: "123456" }), {
    verified: true,
    verificationCode: 100,
    referenceId: "123456",
  });
});

test("accepts already-verified code 101 with a reference id", () => {
  assert.deepEqual(getPaymentVerificationDecision({ code: "101", refId: 123456 }), {
    verified: true,
    verificationCode: 101,
    referenceId: "123456",
  });
});

test("rejects successful-looking codes when the reference id is missing or blank", () => {
  for (const refId of [null, undefined, "", "   "]) {
    assert.deepEqual(getPaymentVerificationDecision({ code: 100, refId }), {
      verified: false,
      verificationCode: 100,
      referenceId: "",
    });
  }
});

test("rejects non-success, malformed, and missing verification codes", () => {
  for (const code of [0, 99, 200, "invalid", null, undefined]) {
    assert.equal(
      getPaymentVerificationDecision({ code, refId: "123456" }).verified,
      false,
    );
  }
});

test("does not accept an empty or missing verification payload", () => {
  assert.deepEqual(getPaymentVerificationDecision(null), {
    verified: false,
    verificationCode: Number.NaN,
    referenceId: "",
  });
  assert.equal(getPaymentVerificationDecision({}).verified, false);
});
