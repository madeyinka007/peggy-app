import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Dev-only convenience: load `.env.development` from the repo root before
 * parsing, so `pnpm --filter @peggy/api dev` works without manual sourcing.
 * Production/Lambda must inject real env vars — never rely on this file.
 * Skipped when DATABASE_URL is already set (explicit env wins).
 */
const here = dirname(fileURLToPath(import.meta.url));
// src/env.ts -> config -> packages -> repo root
const repoRoot = join(here, "..", "..", "..");
const devEnvPath = join(repoRoot, ".env.development");
if (!process.env.DATABASE_URL && existsSync(devEnvPath)) {
  process.loadEnvFile(devEnvPath);
}

export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url(),
  ADMIN_URL: z.string().url(),
  CORS_ORIGINS: z.string().min(1),
  COOKIE_DOMAIN: z.string().min(1),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  RATE_LIMIT_PRESET: z.enum(["lambda", "dev"]).default("lambda"),
  CONTENT_API_MAX_PAGE_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  // Express "trust proxy": "false" (default, direct exposure), "true", a hop
  // count ("1"), or a comma-separated list of proxy IPs/subnets. Required
  // behind nginx/ALB so per-IP rate limits key on the real client IP.
  TRUST_PROXY: z.string().default("false"),
  AUDIT_RETENTION_MONTHS: z.coerce.number().int().positive().default(12),
  WEBHOOK_WORKER_ENABLED: z.coerce.boolean().default(false),
  SESSION_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  SESSION_UPDATE_AGE_H: z.coerce.number().int().positive().default(24),
  COOKIE_CACHE_S: z.coerce.number().int().positive().default(300),
  NEXT_PUBLIC_API_URL: z.string().url().optional(),
  NEXT_PUBLIC_DEFAULT_LOCALE: z.string().default("en"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type Config = z.infer<typeof envSchema>;

export function parseConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Config validation failed:\n${issues}`);
  }
  return result.data;
}

let cached: Config | null = null;
export function getConfig(): Config {
  if (!cached) cached = parseConfig();
  return cached;
}

export function resetConfig() { cached = null; }
