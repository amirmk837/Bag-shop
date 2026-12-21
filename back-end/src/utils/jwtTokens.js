import jwt from "jsonwebtoken";

const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== "string" || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("JWT_SECRET باید حداقل ۳۲ بایت باشد.");
  }
  return secret;
};

export const createAuthToken = (user) =>
  jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      username: user.username,
      tokenVersion: Number.isSafeInteger(user.tokenVersion) ? user.tokenVersion : 0,
    },
    getJwtSecret(),
    {
      algorithm: "HS256",
      expiresIn: "24h",
      issuer: "bag-shop-api",
      audience: "bag-shop-client",
    },
  );

export const verifyToken = (token) =>
  jwt.verify(token, getJwtSecret(), {
    algorithms: ["HS256"],
    issuer: "bag-shop-api",
    audience: "bag-shop-client",
  });
