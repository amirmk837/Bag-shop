import assert from "node:assert/strict";
import test from "node:test";
import {
  isAllowedOrderTransition,
  normalizeRequiredReason,
  requiresPhysicalInventoryReturn,
} from "../src/services/orderLifecycle.rules.js";

test("allows only explicitly declared order status transitions", () => {
  const expected = {
    PENDING: ["CANCELLED"],
    PAID: ["CONFIRMED"],
    CONFIRMED: ["PROCESSING", "CANCELLED"],
    PROCESSING: ["SHIPPED", "CANCELLED"],
    SHIPPED: ["DELIVERED"],
    DELIVERED: [],
    CANCELLED: ["PENDING"],
  };

  for (const [from, destinations] of Object.entries(expected)) {
    for (const to of Object.keys(expected)) {
      assert.equal(
        isAllowedOrderTransition(from, to),
        destinations.includes(to),
        `unexpected transition: ${from} -> ${to}`,
      );
    }
  }

  assert.equal(isAllowedOrderTransition("UNKNOWN", "PENDING"), false);
  assert.equal(isAllowedOrderTransition("PENDING", "UNKNOWN"), false);
});

test("requires physical item-level return confirmation after shipment", () => {
  assert.equal(requiresPhysicalInventoryReturn("SHIPPED"), true);
  assert.equal(requiresPhysicalInventoryReturn("DELIVERED"), true);
  assert.equal(requiresPhysicalInventoryReturn("PROCESSING"), false);
  assert.equal(requiresPhysicalInventoryReturn("CANCELLED"), false);
});

test("normalizes and bounds audit reasons", () => {
  assert.equal(normalizeRequiredReason("  بررسی انبار  "), "بررسی انبار");
  assert.equal(normalizeRequiredReason("12345"), "12345");
  assert.equal(normalizeRequiredReason("x".repeat(500)), "x".repeat(500));
  assert.equal(normalizeRequiredReason("کم"), null);
  assert.equal(normalizeRequiredReason("x".repeat(501)), null);
  assert.equal(normalizeRequiredReason(null), null);
});
