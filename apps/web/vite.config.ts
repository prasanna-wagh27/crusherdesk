import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = new URL(".", import.meta.url).pathname;

// In dev the browser talks to this origin and Vite forwards the API paths, so the login cookie
// stays same-origin. In production serve the app and /v1 from one host, or set VITE_API_URL.
const api = process.env.API_PROXY ?? "http://localhost:3000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": `${root}src` } },
  server: { port: 5173, proxy: { "/v1": api, "/healthz": api } },
  build: { sourcemap: false, target: "es2022" },
});
