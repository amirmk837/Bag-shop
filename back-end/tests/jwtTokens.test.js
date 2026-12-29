import assert from "node:assert/strict";
import test from "node:test";
import jwt from "jsonwebtoken";
import { createAuthToken, verifyToken } from "../src/utils/jwtTokens.js";

const withJwtSecret = (run) => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-only-jwt-secret-with-at-least-32-bytes";
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
};

test("creates and verifies a JWT with expected identity and session claims", () => {
  withJwtSecret(() => {
    const token = createAuthToken({
      id: 42, role: "ADMIN_STAFF", username: "test-admin", tokenVersion: 7,
    });
    const payload = verifyToken(token);
    assert.equal(payload.sub, "42");
    assert.equal(payload.role, "ADMIN_STAFF");
    assert.equal(payload.username, "test-admin");
    assert.equal(payload.tokenVersion, 7);
    assert.equal(payload.iss, "bag-shop-api");
    assert.equal(payload.aud, "bag-shop-client");
    assert.ok(payload.exp > payload.iat);
  });
});

test("defaults a missing or invalid token version to zero", () => {
  withJwtSecret(() => {
    const token = createAuthToken({
      id: 9, role: "USER", username: "test-user", tokenVersion: Number.NaN,
    });
    assert.equal(verifyToken(token).tokenVersion, 0);
  });
});

test("rejects tampered tokens and secrets shorter than 32 bytes", () => {
  withJwtSecret(() => {
    const token = createAuthToken({ id: 1, role: "USER", username: "test-user", tokenVersion: 0 });
    assert.throws(() => verifyToken(`${token}tampered`));
  });

  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "too-short";
  try {
    assert.throws(() => createAuthToken({ id: 1, role: "USER", username: "x" }));
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
});


test("rejects tokens with an untrusted issuer, audience, or signing algorithm", () => {
  withJwtSecret(() => {
    const secret = process.env.JWT_SECRET;
    const claims = { sub: "42", tokenVersion: 0 };

    const wrongIssuer = jwt.sign(claims, secret, {
      algorithm: "HS256",
      expiresIn: "1h",
      issuer: "attacker-controlled-issuer",
      audience: "bag-shop-client",
    });
    const wrongAudience = jwt.sign(claims, secret, {
      algorithm: "HS256",
      expiresIn: "1h",
      issuer: "bag-shop-api",
      audience: "attacker-controlled-audience",
    });
    const wrongAlgorithm = jwt.sign(claims, secret, {
      algorithm: "HS384",
      expiresIn: "1h",
      issuer: "bag-shop-api",
      audience: "bag-shop-client",
    });

    assert.throws(() => verifyToken(wrongIssuer));
    assert.throws(() => verifyToken(wrongAudience));
    assert.throws(() => verifyToken(wrongAlgorithm));
  });
});
