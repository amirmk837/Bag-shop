import assert from "node:assert/strict";
import test from "node:test";
import {
  getBankTransferReviewTransition,
  getDefinitiveFailedZarinpalCode,
  isBankTransferReceiptSubmissionReady,
  isBankTransferReviewReady,
  isOnlinePaymentCallbackReady,
} from "../src/utils/paymentWorkflow.rules.js";

test("only explicit Zarinpal no-financial-operation and unsuccessful codes can be reconciled as unpaid", () => {
  assert.equal(getDefinitiveFailedZarinpalCode({ code: -21, refId: null }), -21);
  assert.equal(getDefinitiveFailedZarinpalCode({ code: -22, refId: "" }), -22);
  for (const verification of [
    { code: -1, refId: null },
    { code: -33, refId: null },
    { code: 100, refId: "123" },
    { code: 101, refId: "123" },
    { code: -21, refId: "unexpected-reference" },
    { code: -22, refId: "unexpected-reference" },
    { code: Number.NaN, refId: null },
    null,
  ]) {
    assert.equal(getDefinitiveFailedZarinpalCode(verification), null);
  }
});

test("online callback accepts only REQUESTED payment for PENDING order", () => {
  assert.equal(isOnlinePaymentCallbackReady({ paymentStatus: "REQUESTED", orderStatus: "PENDING" }), true);
  for (const paymentStatus of ["CREATED", "REQUESTING", "PAID", "REJECTED", "UNDER_REVIEW"]) {
    assert.equal(isOnlinePaymentCallbackReady({ paymentStatus, orderStatus: "PENDING" }), false);
  }
  for (const orderStatus of ["PAID", "CANCELLED", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED"]) {
    assert.equal(isOnlinePaymentCallbackReady({ paymentStatus: "REQUESTED", orderStatus }), false);
  }
});

test("bank receipt submission permits only new or rejected submissions on live pending orders", () => {
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "CREATED", orderStatus: "PENDING" }), true);
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "REJECTED", submissionStatus: "REJECTED", orderStatus: "PENDING" }), true);
  for (const paymentStatus of ["REQUESTING", "REQUESTED", "UNDER_REVIEW", "PAID"]) {
    assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus, orderStatus: "PENDING" }), false);
  }
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "CREATED", submissionStatus: "PENDING", orderStatus: "PENDING" }), false);
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "REJECTED", submissionStatus: "APPROVED", orderStatus: "PENDING" }), false);
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "CREATED", orderStatus: "CANCELLED" }), false);
  assert.equal(isBankTransferReceiptSubmissionReady({ paymentStatus: "CREATED", orderStatus: "PENDING", archivedAt: new Date() }), false);
});

test("bank receipt review requires all four current-state invariants", () => {
  const valid = { submissionStatus: "PENDING", paymentStatus: "UNDER_REVIEW", orderStatus: "PENDING" };
  assert.equal(isBankTransferReviewReady(valid), true);
  assert.equal(isBankTransferReviewReady({ ...valid, submissionStatus: "APPROVED" }), false);
  assert.equal(isBankTransferReviewReady({ ...valid, paymentStatus: "REJECTED" }), false);
  assert.equal(isBankTransferReviewReady({ ...valid, orderStatus: "CANCELLED" }), false);
  assert.equal(isBankTransferReviewReady({ ...valid, archivedAt: new Date() }), false);
});

test("bank review decisions map to explicit submission/payment/order states", () => {
  assert.deepEqual(getBankTransferReviewTransition("APPROVE"), {
    submissionStatus: "APPROVED", paymentStatus: "PAID", orderStatus: "PAID",
  });
  assert.deepEqual(getBankTransferReviewTransition("REJECT"), {
    submissionStatus: "REJECTED", paymentStatus: "REJECTED", orderStatus: "PENDING",
  });
  assert.equal(getBankTransferReviewTransition("UNKNOWN"), null);
});
