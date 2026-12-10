import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

/**
 * Root config: runs every package's tests as one project each and merges coverage into one report.
 * Thresholds (docs/spec/testing.md "Coverage gates"):
 *   - packages/shared, packages/sync, packages/print and the API's domain code: 90% lines / 85% branches
 *   - whole repo: 80% lines
 * packages/sync and packages/print are added to the gate as soon as they exist.
 */
const GATED_LINES = 90;
const GATED_BRANCHES = 85;
const gate = { lines: GATED_LINES, branches: GATED_BRANCHES };

// API "service/domain logic" = everything that is not HTTP wiring, boot or one-off admin scripts.
const apiDomain =
  "apps/api/src/{billing,cash,devices,diag,files,import,masters,members,ocr,pdf,plants,recycle,reports,security,super-admin,support,sync,trips}/**/*.ts";
const gated = [
  "packages/shared/src/**/*.ts",
  "packages/sync/src/**/*.ts",
  "packages/print/src/**/*.ts",
  apiDomain,
].filter((g) => g === apiDomain || existsSync(g.replace("/**/*.ts", "")));

export default defineConfig({
  test: {
    projects: ["apps/*", "packages/*"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      include: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
      exclude: [
        "**/*.d.ts",
        "**/*.test.ts",
        "**/test/**",
        "apps/demo/**",
        "packages/db/src/schema/**",
        "packages/db/src/testing.ts",
      ],
      thresholds: {
        lines: 80,
        ...Object.fromEntries(gated.map((g) => [g, gate])),
      },
    },
  },
});
