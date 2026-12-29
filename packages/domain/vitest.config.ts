import { defineConfig } from "vitest/config";

// Pure domain tests: no DB, no network. Coverage gate on the filter
// compiler (constitution VII: ≥80% branch coverage).
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["**/dist/**", "**/node_modules/**"],
    coverage: {
      provider: "v8",
      include: ["src/content-query/**"],
      reporter: ["text-summary", "text"],
      thresholds: { branches: 80 },
    },
  },
});
