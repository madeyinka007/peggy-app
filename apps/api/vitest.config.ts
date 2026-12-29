import { defineConfig } from "vitest/config";

// HTTP tests. `*.unit.test.ts` run with no DB (CI `test` job);
// everything else (`*.integration.test.ts`) runs against `peggy_test`
// via `test:integration`. Values can be overridden from the real env.
const testEnv: Record<string, string> = {
  DATABASE_URL: process.env.DATABASE_URL ?? "postgres://peggy:peggy@localhost:5432/peggy_test",
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "peggy-test-secret-min-32-chars-long!",
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  ADMIN_URL: process.env.ADMIN_URL ?? "http://localhost:3001",
  CORS_ORIGINS: process.env.CORS_ORIGINS ?? "http://localhost:3001",
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN ?? "localhost",
  NODE_ENV: "test",
};

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["**/dist/**", "**/node_modules/**"],
    fileParallelism: false,
    sequence: { concurrent: false },
    env: testEnv,
  },
});
