import { defineConfig, loadEnv } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "VITE_");

  if (mode === "staging") {
    if (env.VITE_SITE_ORIGIN !== "https://staging.persoona.ir") {
      throw new Error("Staging builds require VITE_SITE_ORIGIN=https://staging.persoona.ir.");
    }
    if (env.VITE_API_URL !== "https://staging-api.persoona.ir/api") {
      throw new Error("Staging builds require VITE_API_URL=https://staging-api.persoona.ir/api.");
    }
    if (env.VITE_PAYMENT_FLOW_READY !== "true") {
      throw new Error("Staging builds require VITE_PAYMENT_FLOW_READY=true so the Sandbox checkout can be accepted.");
    }
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      babel({ presets: [reactCompilerPreset()] }),
    ],
  };
});
