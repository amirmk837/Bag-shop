const stagingEnabled = ["true", "1"].includes(process.env.STAGING_ENVIRONMENT);

export const AUTH_COOKIE_NAME = stagingEnabled
  ? "__Host-staging_auth_token"
  : "auth_token";
