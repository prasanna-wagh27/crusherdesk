import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/local-stack.ts",
  workers: 1,
  timeout: 50_000,
  use: {
    baseURL: "http://127.0.0.1:5181",
    locale: "en-IN",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
});
