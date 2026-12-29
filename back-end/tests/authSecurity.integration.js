import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === "1";

const createResponse = () => ({
  statusCode: 200,
  headers: {},
  body: null,
  cookies: [],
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
  cookie(name, value, options) {
    this.cookies.push({ name, value, options });
    return this;
  },
});

const invokeAuthentication = async (requireAuth, cookieHeader) => {
  const request = { headers: { cookie: cookieHeader } };
  const response = createResponse();
  let nextCalled = false;
  await requireAuth(request, response, () => {
    nextCalled = true;
  });
  return { request, response, nextCalled };
};

test("PostgreSQL authentication rejects client-controlled role escalation and invalid sessions", {
  skip: !enabled,
  timeout: 30000,
}, async () => {
  assert.equal(process.env.NODE_ENV, "test", "Integration tests must run in NODE_ENV=test.");
  const databaseUrl = new URL(process.env.DATABASE_URL || "");
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname),
    "Refusing to run authentication integration tests against a remote database.",
  );
  assert.equal(
    databaseUrl.pathname,
    "/persoona_test",
    "Authentication integration tests are restricted to the disposable persoona_test database.",
  );

  const previousJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "persoona-ci-auth-secret-that-is-never-used-in-production";
  const [
    { default: prisma },
    { registerController, loginController },
    { createAuthToken },
    { requireAuth },
    { requirePermission },
    { AUTH_COOKIE_NAME },
  ] = await Promise.all([
    import("../src/config/prisma.js"),
    import("../src/controllers/auth.controller.js"),
    import("../src/utils/jwtTokens.js"),
    import("../src/middlewares/auth.middleware.js"),
    import("../src/middlewares/authorization.middleware.js"),
    import("../src/utils/authCookie.js"),
  ]);

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const username = `ci-auth-${suffix}`;
  const phone = `09${String(crypto.randomInt(100000000, 999999999))}`;
  const password = `CI-Auth!${crypto.randomUUID()}`;
  let userId;

  try {
    // Malformed payload shapes and non-string credentials must fail as client
    // errors and must never result in an authentication cookie.
    for (const body of [
      null,
      [],
      { identifier: { value: username }, password },
      { identifier: username, password: 123 },
    ]) {
      const response = createResponse();
      await loginController({ body }, response);
      assert.equal(response.statusCode, 400);
      assert.equal(response.cookies.length, 0);
    }

    for (const body of [
      { username: [], phone, password },
      { username: "x", phone, password },
      { username, phone: 123, password },
      { username, phone: "invalid-phone", password },
      { username, phone, password: "short" },
    ]) {
      const response = createResponse();
      await registerController({ body }, response);
      assert.equal(response.statusCode, 400);
      assert.equal(response.cookies.length, 0);
    }

    // Extra privilege fields supplied by a client must be ignored. The service
    // creates a customer role and an empty permission list server-side.
    const registration = createResponse();
    await registerController({
      body: {
        username,
        phone,
        password,
        role: "ADMIN",
        permissions: ["MANAGE_PRODUCTS", "RECONCILE_PAYMENTS"],
        isActive: true,
        tokenVersion: 999,
      },
    }, registration);

    assert.equal(registration.statusCode, 201);
    assert.equal(registration.cookies.length, 1);
    assert.equal(registration.body.user.role, "USER");
    assert.deepEqual(registration.body.user.permissions, []);

    const persistedUser = await prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        phone: true,
        role: true,
        permissions: true,
        tokenVersion: true,
        isActive: true,
        deletedAt: true,
      },
    });
    assert.ok(persistedUser);
    userId = persistedUser.id;
    assert.equal(persistedUser.role, "USER");
    assert.deepEqual(persistedUser.permissions, []);
    assert.equal(persistedUser.tokenVersion, 0);

    // A user-supplied password cannot authenticate without a matching stored
    // bcrypt hash, and a failed login must not issue an authentication cookie.
    const failedLogin = createResponse();
    await loginController({
      body: { identifier: username, password: "definitely-not-the-password" },
    }, failedLogin);
    assert.equal(failedLogin.statusCode, 401);
    assert.equal(failedLogin.cookies.length, 0);

    const successfulLogin = createResponse();
    await loginController({ body: { identifier: username, password } }, successfulLogin);
    assert.equal(successfulLogin.statusCode, 200);
    assert.equal(successfulLogin.cookies.length, 1);
    assert.equal(successfulLogin.body.user.role, "USER");
    assert.deepEqual(successfulLogin.body.user.permissions, []);

    const sessionToken = successfulLogin.cookies[0].value;
    const validSession = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(sessionToken)}`,
    );
    assert.equal(validSession.response.statusCode, 200);
    assert.equal(validSession.nextCalled, true);
    assert.equal(validSession.request.user.role, "USER");
    assert.deepEqual(validSession.request.user.permissions, []);

    // Even correctly signed JWTs must use the exact canonical claim types and
    // formats emitted by createAuthToken; coercible strings are not accepted.
    const malformedClaimTokens = [
      { sub: ` ${userId} `, tokenVersion: 0 },
      { sub: `${userId}e0`, tokenVersion: 0 },
      { sub: `0x${userId.toString(16)}`, tokenVersion: 0 },
      { sub: `0${userId}`, tokenVersion: 0 },
      { sub: String(userId), tokenVersion: "0" },
    ].map((claims) => jwt.sign(claims, process.env.JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "1h",
      issuer: "bag-shop-api",
      audience: "bag-shop-client",
    }));

    for (const malformedToken of malformedClaimTokens) {
      const malformedSession = await invokeAuthentication(
        requireAuth,
        `${AUTH_COOKIE_NAME}=${encodeURIComponent(malformedToken)}`,
      );
      assert.equal(malformedSession.nextCalled, false);
      assert.equal(malformedSession.response.statusCode, 401);
    }

    // Even a correctly signed token claiming ADMIN cannot override the role
    // loaded from PostgreSQL; route permission checks consume the DB identity.
    const forgedRoleToken = createAuthToken({ ...persistedUser, role: "ADMIN" });
    const forgedRoleSession = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(forgedRoleToken)}`,
    );
    assert.equal(forgedRoleSession.nextCalled, true);
    assert.equal(forgedRoleSession.request.user.role, "USER");
    const deniedResponse = createResponse();
    let privilegedRouteReached = false;
    requirePermission("MANAGE_PRODUCTS")(
      forgedRoleSession.request,
      deniedResponse,
      () => { privilegedRouteReached = true; },
    );
    assert.equal(privilegedRouteReached, false);
    assert.equal(deniedResponse.statusCode, 403);

    // A request without an authentication cookie must still fail closed.
    const missingCookie = await invokeAuthentication(requireAuth, undefined);
    assert.equal(missingCookie.nextCalled, false);
    assert.equal(missingCookie.response.statusCode, 401);

    // Ambiguous duplicate cookies, malformed encoding, and signature tampering
    // must all fail closed before any protected route is reached.
    const duplicateCookie = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${sessionToken}; ${AUTH_COOKIE_NAME}=${sessionToken}`,
    );
    assert.equal(duplicateCookie.nextCalled, false);
    assert.equal(duplicateCookie.response.statusCode, 401);

    const malformedCookie = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=%E0%A4%A`,
    );
    assert.equal(malformedCookie.nextCalled, false);
    assert.equal(malformedCookie.response.statusCode, 401);

    const tamperedCookie = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(`${sessionToken}tampered`)}`,
    );
    assert.equal(tamperedCookie.nextCalled, false);
    assert.equal(tamperedCookie.response.statusCode, 401);

    // Incrementing the server-side token version revokes a previously issued
    // cookie even when its JWT signature and expiry are otherwise valid.
    await prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
    const revokedSession = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(sessionToken)}`,
    );
    assert.equal(revokedSession.nextCalled, false);
    assert.equal(revokedSession.response.statusCode, 401);

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        role: true,
        tokenVersion: true,
      },
    });
    const inactiveToken = createAuthToken(currentUser);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    const inactiveSession = await invokeAuthentication(
      requireAuth,
      `${AUTH_COOKIE_NAME}=${encodeURIComponent(inactiveToken)}`,
    );
    assert.equal(inactiveSession.nextCalled, false);
    assert.equal(inactiveSession.response.statusCode, 401);
  } finally {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});
