import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config/env.js";
import { zarinpalCallbackController } from "../src/controllers/payment.controller.js";

test("Zarinpal callback always redirects to a validated frontend origin", async () => {
  const redirects = [];
  const response = {
    redirect(status, location) {
      redirects.push({ status, location });
      return this;
    },
  };

  await zarinpalCallbackController({ query: {} }, response);

  assert.equal(redirects.length, 1);
  assert.equal(redirects[0].status, 303);
  const resultUrl = new URL(redirects[0].location);
  const expectedOrigin = config.FRONTEND_URL || config.FRONTEND_ORIGINS[0];
  assert.equal(resultUrl.origin, expectedOrigin);
  assert.equal(resultUrl.pathname, "/payment/result");
  assert.equal(resultUrl.searchParams.get("status"), "error");
  assert.ok(config.FRONTEND_ORIGINS.includes(resultUrl.origin));
});
