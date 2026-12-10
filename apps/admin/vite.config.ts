import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = new URL(".", import.meta.url).pathname;

// Outgrid console: its own bundle, never part of apps/web. `@/` points at apps/web/src so the
// shared UI kit (components/ui) and its helpers are reused as-is; console code lives under `@admin/`.
const api = process.env.API_PROXY ?? "http://localhost:3000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // One React (and one query client) even though the kit's files resolve from apps/web.
  resolve: {
    alias: { "@admin": `${root}src`, "@": `${root}../web/src` },
    dedupe: ["react", "react-dom", "@tanstack/react-query"],
  },
  server: { port: 5174, proxy: { "/v1/super-admin": api } },
  build: { sourcemap: false, target: "es2022" },
});
