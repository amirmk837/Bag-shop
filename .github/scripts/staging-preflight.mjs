import path from "node:path";
import { fileURLToPath } from "node:url";

export function parseStagingOrigin(value, label = "origin") {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute URL`);
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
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

  if (host === "persoona.ir" || host.endsWith(".persoona.ir")) {
    throw new Error(`${label} resolves to the Production domain; refusing to probe it`);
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

  // Return a canonical origin so equivalent trailing-dot hostnames compare equally.
  url.hostname = host;
  return url.origin;
}

export function validateStagingOrigins(frontendValue, backendValue) {
  const frontend = parseStagingOrigin(frontendValue, "frontend_url");
  const backend = parseStagingOrigin(backendValue, "backend_url");
  if (frontend === backend) {
    throw new Error("Frontend and backend Staging origins must be separate");
  }
  return { frontend, backend };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    validateStagingOrigins(process.env.FRONTEND_URL, process.env.BACKEND_URL);
    console.log("Validated two distinct HTTPS origins; Production persoona.ir is explicitly blocked.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
