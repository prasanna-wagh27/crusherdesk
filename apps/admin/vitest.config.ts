import { defineConfig } from "vitest/config";

const root = new URL(".", import.meta.url).pathname;

// Unit tests only; the browser suite in e2e/ runs under Playwright. Aliases match vite.config.ts.
export default defineConfig({
  resolve: { alias: { "@admin": `${root}src`, "@": `${root}../web/src` } },
  test: { include: ["test/**/*.test.{ts,tsx}"] },
});
