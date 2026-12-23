import path from "node:path";
import { fileURLToPath } from "node:url";

const STAGING_FRONTEND_HOST = "staging.persoona.ir";
const STAGING_BACKEND_HOST = "staging-api.persoona.ir";
const normalizeHost = (hostname) => hostname.toLowerCase().replace(/\\.$/, "");
const isPersoonaHost = (hostname) => {
  const host = normalizeHost(hostname);
  return host === "persoona.ir" || host.endsWith(".persoona.ir");
};

export function parseStagingOrigin(value, label = "origin", expectedPersoonaHost = null) {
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
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${label} must be a clean HTTPS origin without credentials, path, query or fragment`);
  }

  if (isPersoonaHost(host) && host !== expectedPersoonaHost) {
    throw new Error(`${label} is not an approved dedicated Persoona Staging host`);
  }

  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0"
  ) {
    throw new Error(`${label} must be a remotely reachable Staging HTTPS origin`);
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

  const frontendUrl = new URL(frontend);
  const backendUrl = new URL(backend);
  const usesPersoonaDomain = isPersoonaHost(frontendUrl.hostname) || isPersoonaHost(backendUrl.hostname);
  if (
    usesPersoonaDomain &&
    (normalizeHost(frontendUrl.hostname) !== STAGING_FRONTEND_HOST ||
      normalizeHost(backendUrl.hostname) !== STAGING_BACKEND_HOST)
  ) {
    throw new Error("Persoona Staging must use both dedicated hosts: staging.persoona.ir and staging-api.persoona.ir");
  }

  return { frontend, backend };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    validateStagingOrigins(process.env.FRONTEND_URL, process.env.BACKEND_URL);
    console.log("Validated separate HTTPS Staging origins; only the two dedicated Persoona Staging hosts are permitted under persoona.ir.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
