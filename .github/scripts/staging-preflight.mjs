import path from "node:path";
import { fileURLToPath } from "node:url";

const STAGING_FRONTEND_HOST = "staging.persoona.ir";
const STAGING_BACKEND_HOST = "staging-api.persoona.ir";
const normalizeHost = (hostname) => hostname.toLowerCase().replace(/\.$/, "");

export function parseStagingOrigin(value, label = "origin", expectedHost = null) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute URL`);
  }

  const host = normalizeHost(url.hostname);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${label} must be a clean HTTPS origin on the default port, without credentials, path, query or fragment`);
  }

  if (!expectedHost || host !== expectedHost) {
    throw new Error(`${label} must use the dedicated Staging host ${expectedHost ?? "(not configured)"}`);
  }

  url.hostname = host;
  return url.origin;
}

export function validateStagingOrigins(frontendValue, backendValue) {
  const frontend = parseStagingOrigin(frontendValue, "frontend_url", STAGING_FRONTEND_HOST);
  const backend = parseStagingOrigin(backendValue, "backend_url", STAGING_BACKEND_HOST);
  if (frontend === backend) {
    throw new Error("Frontend and backend Staging origins must be separate");
  }

  return { frontend, backend };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    validateStagingOrigins(process.env.FRONTEND_URL, process.env.BACKEND_URL);
    console.log("Validated the two dedicated Persoona Staging HTTPS origins; all other hosts and non-default ports are rejected.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
