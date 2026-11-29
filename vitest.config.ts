import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@uigw/protocol": r("./packages/protocol/src/index.ts"),
      "@uigw/design-md": r("./packages/design-md/src/index.ts"),
      "@uigw/profile": r("./packages/profile/src/index.ts"),
      "@uigw/kb": r("./packages/kb/src/index.ts"),
      "@uigw/adapters": r("./packages/adapters/src/index.ts"),
      "@uigw/matcher": r("./packages/matcher/src/index.ts"),
      "@uigw/verifier": r("./packages/verifier/src/index.ts"),
      "@uigw/gateway": r("./packages/gateway/src/index.ts"),
      "@uigw/orchestrator": r("./packages/orchestrator/src/index.ts"),
      "@uigw/evals": r("./evals/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "evals/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "./.tmp/coverage",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/index.ts", "**/*.d.ts"],
      thresholds: {
        statements: 78,
        branches: 74,
        functions: 76,
        lines: 78,
      },
    },
  },
});
