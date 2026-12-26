import assert from "node:assert/strict";
import test from "node:test";
import {
  STALE_PAYMENT_THRESHOLDS_MS,
  classifyStalePayment,
} from "../src/services/paymentMonitoring.rules.js";

const now = new Date("2026-12-26T12:00:00.000Z");

test("uses separate conservative thresholds for each in-flight payment state", () => {
  assert.equal(STALE_PAYMENT_THRESHOLDS_MS.CREATED, 120000);
  assert.equal(STALE_PAYMENT_THRESHOLDS_MS.REQUESTING, 300000);
  assert.equal(STALE_PAYMENT_THRESHOLDS_MS.REQUESTED, 1800000);
});

test("does not flag payments younger than their state threshold", () => {
  for (const [status, thresholdMs] of Object.entries(STALE_PAYMENT_THRESHOLDS_MS)) {
    const payment = {
      id: 12,
      orderId: 34,
      status,
      updatedAt: new Date(now.getTime() - thresholdMs + 1),
    };
    assert.equal(classifyStalePayment(payment, now), null);
  }
});

test("flags a stale payment at its threshold and creates a stable idempotency key", () => {
  const result = classifyStalePayment({
    id: 12,
    orderId: 34,
    status: "REQUESTED",
    updatedAt: new Date(now.getTime() - STALE_PAYMENT_THRESHOLDS_MS.REQUESTED),
  }, now);

  assert.deepEqual(result, {
    paymentId: 12,
    orderId: 34,
    status: "REQUESTED",
    ageMs: 1800000,
    thresholdMs: 1800000,
    eventKey: "payment:12:stale:REQUESTED",
  });
});

test("ignores terminal, unknown, and malformed payment records", () => {
  assert.equal(classifyStalePayment({ id: 1, orderId: 2, status: "PAID", updatedAt: now }, now), null);
  assert.equal(classifyStalePayment({ id: 1, orderId: 2, status: "FAILED", updatedAt: now }, now), null);
  assert.equal(classifyStalePayment({ id: 0, orderId: 2, status: "REQUESTED", updatedAt: now }, now), null);
  assert.equal(classifyStalePayment({ id: 1, orderId: 0, status: "REQUESTED", updatedAt: now }, now), null);
  assert.equal(classifyStalePayment({ id: 1, orderId: 2, status: "REQUESTED", updatedAt: "invalid" }, now), null);
});
