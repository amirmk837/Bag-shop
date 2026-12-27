import "dotenv/config";
import { z } from "zod";

const booleanFromEnv = z.preprocess(
  (value) => {
    if (value === undefined) return undefined;
    if (value === "true" || value === "1") return true;
    if (value === "false" || value === "0") return false;
    return value;
  },
  z.boolean(),
);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  STAGING_ENVIRONMENT: booleanFromEnv.default(false),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must contain at least 32 characters."),
  DATABASE_URL: z.string().url().refine(
    (value) => ["postgres:", "postgresql:"].includes(new URL(value).protocol),
    "DATABASE_URL must be a PostgreSQL connection URL.",
  ),
  FRONTEND_ORIGINS: z.string().min(1),
  FRONTEND_URL: z.string().trim().default(""),
  TRUST_PROXY: booleanFromEnv.default(false),
  ZARINPAL_SANDBOX: booleanFromEnv.default(false),
  PAYMENT_CALLBACK_URL: z.string().trim().default(""),
  PAYMENT_SETTINGS_ENCRYPTION_KEY: z.string().trim().default(""),
  ZARINPAL_LIVE_PAYMENTS_ALLOWED: booleanFromEnv.default(false),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid server environment configuration:\n${issues.join("\n")}`);
}

const env = parsed.data;

if (env.STAGING_ENVIRONMENT && env.NODE_ENV !== "production") {
  throw new Error("STAGING_ENVIRONMENT may be enabled only with NODE_ENV=production.");
}

const STAGING_FRONTEND_HOST = "staging.persoona.ir";
const STAGING_BACKEND_HOST = "staging-api.persoona.ir";
const normalizeHostname = (hostname) => hostname.toLowerCase().replace(/\.$/, "");

if (env.STAGING_ENVIRONMENT) {
  const databaseName = decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1));
  if (databaseName !== "persoona_staging") {
    throw new Error("Staging DATABASE_URL must point to the dedicated persoona_staging database.");
  }
  if (env.PORT !== 5001) {
    throw new Error("Staging PORT must be 5001 and must not share the Production backend port.");
  }
  if (!env.TRUST_PROXY) {
    throw new Error("TRUST_PROXY=true is required for the HTTPS Staging reverse proxy.");
  }
  if (!env.ZARINPAL_SANDBOX) {
    throw new Error("ZARINPAL_SANDBOX=true is required in Staging.");
  }
  if (env.ZARINPAL_LIVE_PAYMENTS_ALLOWED) {
    throw new Error("ZARINPAL_LIVE_PAYMENTS_ALLOWED must remain false in Staging.");
  }
  const encryptionKey = Buffer.from(env.PAYMENT_SETTINGS_ENCRYPTION_KEY, "base64");
  if (
    encryptionKey.length !== 32 ||
    encryptionKey.toString("base64") !== env.PAYMENT_SETTINGS_ENCRYPTION_KEY
  ) {
    throw new Error("Staging requires its own valid 32-byte base64 PAYMENT_SETTINGS_ENCRYPTION_KEY.");
  }
  if (!env.PAYMENT_CALLBACK_URL) {
    throw new Error("PAYMENT_CALLBACK_URL is required in Staging.");
  }
}

if (env.PAYMENT_CALLBACK_URL) {
  let callbackUrl;
  try {
    callbackUrl = new URL(env.PAYMENT_CALLBACK_URL);
  } catch {
    throw new Error("PAYMENT_CALLBACK_URL must be a valid absolute URL.");
  }

  const isLocalhost =
    callbackUrl.hostname === "localhost" ||
    callbackUrl.hostname === "127.0.0.1";

  const isAllowedLocalSandbox =
    env.ZARINPAL_SANDBOX && isLocalhost && callbackUrl.protocol === "http:";

  if (
    env.STAGING_ENVIRONMENT &&
    (normalizeHostname(callbackUrl.hostname) !== STAGING_BACKEND_HOST ||
      callbackUrl.pathname !== "/api/payments/callback" ||
      callbackUrl.search)
  ) {
    throw new Error("Staging PAYMENT_CALLBACK_URL must be the exact HTTPS callback on staging-api.persoona.ir.");
  }

  if (
    callbackUrl.username ||
    callbackUrl.password ||
    callbackUrl.hash ||
    (callbackUrl.protocol !== "https:" && !isAllowedLocalSandbox)
  ) {
    throw new Error("PAYMENT_CALLBACK_URL must use HTTPS (HTTP is allowed only for localhost sandbox).");
  }
}

if (env.NODE_ENV === "production" && env.ZARINPAL_SANDBOX && !env.STAGING_ENVIRONMENT) {
  throw new Error("ZARINPAL_SANDBOX must be disabled in production unless STAGING_ENVIRONMENT=true.");
}

if (env.NODE_ENV === "production" && env.PORT === 5001 && !env.STAGING_ENVIRONMENT) {
  throw new Error("PORT=5001 is reserved for isolated Staging and requires STAGING_ENVIRONMENT=true.");
}

const origins = env.FRONTEND_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean);
if (origins.length === 0) throw new Error("FRONTEND_ORIGINS must contain at least one origin.");

for (const origin of origins) {
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new Error("FRONTEND_ORIGINS contains an invalid URL origin.");
  }

  if (
    env.STAGING_ENVIRONMENT &&
    normalizeHostname(parsedOrigin.hostname) !== STAGING_FRONTEND_HOST
  ) {
    throw new Error("Staging FRONTEND_ORIGINS must contain only https://staging.persoona.ir.");
  }

  if (
    parsedOrigin.origin !== origin ||
    parsedOrigin.pathname !== "/" ||
    parsedOrigin.search ||
    parsedOrigin.hash
  ) {
    throw new Error("Each FRONTEND_ORIGINS entry must be an origin only, without path, query, or fragment.");
  }

  if (env.NODE_ENV === "production" && parsedOrigin.protocol !== "https:") {
    throw new Error("Every FRONTEND_ORIGINS entry must use HTTPS in production.");
  }
}

if (env.STAGING_ENVIRONMENT && !env.FRONTEND_URL) {
  throw new Error("FRONTEND_URL is required in Staging.");
}

if (env.FRONTEND_URL) {
  let frontendUrl;
  try {
    frontendUrl = new URL(env.FRONTEND_URL);
  } catch {
    throw new Error("FRONTEND_URL must be a valid absolute URL.");
  }

  if (
    frontendUrl.username ||
    frontendUrl.password ||
    frontendUrl.pathname !== "/" ||
    frontendUrl.search ||
    frontendUrl.hash ||
    (env.NODE_ENV === "production" && frontendUrl.protocol !== "https:")
  ) {
    throw new Error("FRONTEND_URL must be a clean HTTPS origin in production.");
  }

  if (!origins.includes(frontendUrl.origin)) {
    throw new Error("FRONTEND_URL must be included in FRONTEND_ORIGINS.");
  }

  if (
    env.STAGING_ENVIRONMENT &&
    normalizeHostname(frontendUrl.hostname) !== STAGING_FRONTEND_HOST
  ) {
    throw new Error("Staging FRONTEND_URL must use https://staging.persoona.ir.");
  }
}

// Staging is intentionally pinned to two exact hostnames. Do not broaden this
// to *.persoona.ir: the API auth cookie remains host-only (no Domain attribute),
// CORS/CSRF allow only the exact staging frontend origin, and the staging
// backend must use its own JWT secret, database, storage and payment key.

export const config = Object.freeze({
  ...env,
  IS_STAGING: env.STAGING_ENVIRONMENT,
  FRONTEND_ORIGINS: Object.freeze(origins),
});
