import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { createRateLimiter } from "../src/middlewares/rateLimit.middleware.js";
import { limitAdminManagementMutations, limitAdminPaymentSettingsReads, limitAdminPaymentSettingsUpdates, limitAdminPaymentSecretReveals, createAuthenticatedRouteLimiter } from "../src/middlewares/adminRouteRateLimits.middleware.js";

const createResponse = () => ({
  statusCode: 200,
  headers: {},
  body: null,
  setHeader(name, value) {
    this.headers[name] = value;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("rate limiter rejects requests after the configured per-IP budget", () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 2,
    scope: `test-${crypto.randomUUID()}`,
  });
  const request = () => ({
    ip: "192.0.2.10",
    socket: { remoteAddress: "192.0.2.10" },
  });

  const first = createResponse();
  const second = createResponse();
  const third = createResponse();
  let nextCalls = 0;

  limiter(request(), first, () => { nextCalls += 1; });
  limiter(request(), second, () => { nextCalls += 1; });
  limiter(request(), third, () => { nextCalls += 1; });

  assert.equal(nextCalls, 2);
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(third.statusCode, 429);
  assert.equal(third.headers["RateLimit-Limit"], "2");
  assert.equal(third.headers["RateLimit-Remaining"], "0");
  assert.ok(Number(third.headers["Retry-After"]) >= 1);
});

test("separate IP addresses receive separate rate-limit buckets", () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    scope: `test-${crypto.randomUUID()}`,
  });
  const createRequest = (ip) => ({
    ip,
    socket: { remoteAddress: ip },
  });

  const first = createResponse();
  const second = createResponse();
  let nextCalls = 0;

  limiter(createRequest("192.0.2.11"), first, () => { nextCalls += 1; });
  limiter(createRequest("192.0.2.12"), second, () => { nextCalls += 1; });

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(nextCalls, 2);
});

test("custom identity keys isolate authenticated admin buckets on a shared IP", () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    scope: `admin-test-${crypto.randomUUID()}`,
    keyGenerator: (req) => `admin:${req.user.id}`,
  });
  const createRequest = (id) => ({
    ip: "192.0.2.20",
    socket: { remoteAddress: "192.0.2.20" },
    user: { id },
  });
  const first = createResponse();
  const second = createResponse();
  const firstRetry = createResponse();
  let nextCalls = 0;

  limiter(createRequest(101), first, () => { nextCalls += 1; });
  limiter(createRequest(202), second, () => { nextCalls += 1; });
  limiter(createRequest(101), firstRetry, () => { nextCalls += 1; });

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(firstRetry.statusCode, 429);
  assert.equal(nextCalls, 2);
});


test("admin management mutation limiter enforces its per-admin budget", () => {
  const firstAdminId = crypto.randomInt(100_000, 900_000);
  const secondAdminId = firstAdminId + 1;
  const createRequest = (id) => ({
    ip: "192.0.2.30",
    socket: { remoteAddress: "192.0.2.30" },
    user: { id },
  });
  const firstAdminResponses = Array.from({ length: 11 }, createResponse);
  const secondAdminResponse = createResponse();
  let nextCalls = 0;

  firstAdminResponses.forEach((response) =>
    limitAdminManagementMutations(createRequest(firstAdminId), response, () => { nextCalls += 1; }),
  );
  limitAdminManagementMutations(createRequest(secondAdminId), secondAdminResponse, () => { nextCalls += 1; });

  assert.equal(firstAdminResponses.slice(0, 10).every((response) => response.statusCode === 200), true);
  assert.equal(firstAdminResponses[10].statusCode, 429);
  assert.equal(secondAdminResponse.statusCode, 200);
  assert.equal(nextCalls, 11);
});


test("authenticated route limiter isolates account buckets and rejects repeated requests", () => {
  const limiter = createAuthenticatedRouteLimiter(
    `account-route-test-${crypto.randomUUID()}`,
    1,
    60_000,
  );
  const createRequest = (id) => ({
    ip: "192.0.2.40",
    socket: { remoteAddress: "192.0.2.40" },
    user: { id },
  });
  const firstAccount = createResponse();
  const secondAccount = createResponse();
  const firstAccountRetry = createResponse();
  let nextCalls = 0;

  limiter(createRequest(301), firstAccount, () => { nextCalls += 1; });
  limiter(createRequest(302), secondAccount, () => { nextCalls += 1; });
  limiter(createRequest(301), firstAccountRetry, () => { nextCalls += 1; });

  assert.equal(firstAccount.statusCode, 200);
  assert.equal(secondAccount.statusCode, 200);
  assert.equal(firstAccountRetry.statusCode, 429);
  assert.equal(nextCalls, 2);
});

test("payment settings budgets are enforced per authenticated admin", () => {
  const firstAdminId = crypto.randomInt(100_000, 900_000);
  const secondAdminId = firstAdminId + 1;
  const createRequest = (id) => ({
    ip: "192.0.2.50",
    socket: { remoteAddress: "192.0.2.50" },
    user: { id },
  });

  const settingsRead = createResponse();
  const settingsUpdate = createResponse();
  const firstAdminReveals = Array.from({ length: 6 }, createResponse);
  const secondAdminReveal = createResponse();

  limitAdminPaymentSettingsReads(createRequest(firstAdminId), settingsRead, () => {});
  limitAdminPaymentSettingsUpdates(createRequest(firstAdminId), settingsUpdate, () => {});
  firstAdminReveals.forEach((response) =>
    limitAdminPaymentSecretReveals(createRequest(firstAdminId), response, () => {}),
  );
  limitAdminPaymentSecretReveals(createRequest(secondAdminId), secondAdminReveal, () => {});

  assert.equal(settingsRead.statusCode, 200);
  assert.equal(settingsUpdate.statusCode, 200);
  assert.equal(firstAdminReveals.slice(0, 5).every((response) => response.statusCode === 200), true);
  assert.equal(firstAdminReveals[5].statusCode, 429);
  assert.equal(secondAdminReveal.statusCode, 200);
});
