import test from "node:test";
import assert from "node:assert/strict";
import {
  getUnsentPaymentExpiryEligibility,
  UNSENT_PAYMENT_MIN_AGE_MS,
} from "../src/services/paymentReconciliation.rules.js";

const now = new Date("2026-12-26T20:00:00.000Z");
const basePayment = {
  status: "CREATED",
  authority: null,
  orderStatus: "PENDING",
  createdAt: new Date(now.getTime() - UNSENT_PAYMENT_MIN_AGE_MS),
};

test("allows expiry exactly at the minimum age for an unsent CREATED payment", () => {
  assert.deepEqual(getUnsentPaymentExpiryEligibility(basePayment, now), {
    eligible: true,
    reason: null,
  });
});

test("does not allow expiry before the minimum age", () => {
  const payment = {
    ...basePayment,
    createdAt: new Date(now.getTime() - UNSENT_PAYMENT_MIN_AGE_MS + 1),
  };
  assert.deepEqual(getUnsentPaymentExpiryEligibility(payment, now), {
    eligible: false,
    reason: "TOO_YOUNG",
  });
});

test("never allows REQUESTING payments to expire without a saved authority", () => {
  assert.equal(
    getUnsentPaymentExpiryEligibility(
      { ...basePayment, status: "REQUESTING" },
      now,
    ).eligible,
    false,
  );
});

test("never allows a payment with an authority to use the unsent expiry path", () => {
  assert.equal(
    getUnsentPaymentExpiryEligibility(
      { ...basePayment, authority: "A00000000000000000000000000000000000" },
      now,
    ).eligible,
    false,
  );
});

test("never allows expiry when the order is no longer PENDING", () => {
  assert.deepEqual(
    getUnsentPaymentExpiryEligibility(
      { ...basePayment, orderStatus: "CANCELLED" },
      now,
    ),
    { eligible: false, reason: "ORDER_NOT_PENDING" },
  );
});

test("rejects malformed creation timestamps", () => {
  assert.deepEqual(
    getUnsentPaymentExpiryEligibility(
      { ...basePayment, createdAt: "not-a-date" },
      now,
    ),
    { eligible: false, reason: "INVALID_CREATED_AT" },
  );
});
