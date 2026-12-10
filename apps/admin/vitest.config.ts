import { defineConfig } from "vitest/config";

// Unit tests only; the browser suite in e2e/ runs under Playwright.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
