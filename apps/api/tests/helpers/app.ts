/**
 * Test app for HTTP suites: the real createApp + content-API router, with
 * the content-API service injected on the test database. The public rate
 * limit defaults to a high value so suites don't trip it; access tests pass
 * a low one explicitly.
 */
import type { Express } from "express";
import pg from "pg";
import { createApp } from "@peggy/http";
import { createDbClient, type DbClient } from "@peggy/db";
import { initContentApi } from "@peggy/auth";
import { contentApiRouter } from "../../src/routes/content-api.js";

let client: DbClient | null = null;

export function testDb(): DbClient {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("missing DATABASE_URL");
    client = createDbClient(url);
    initContentApi(client.db, { maxPageSize: 100 });
  }
  return client;
}

export function buildTestApp(opts: { publicRateLimit?: { limit: number; windowMs: number }; trustProxy?: string } = {}): Express {
  const db = testDb();
  return createApp({
    rateLimitStore: db,
    publicRateLimit: opts.publicRateLimit ?? { limit: 10_000, windowMs: 60_000 },
    ...(opts.trustProxy !== undefined ? { trustProxy: opts.trustProxy } : {}),
    routes: (app) => {
      app.use("/api/v1/public", contentApiRouter);
    },
  });
}

/** Raw pg client for seeding/cleanup in tests. */
export async function rawClient(): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  return c;
}

/** Wipe content + tokens + rate-limit counters; ensure the `en` locale. */
export async function resetContent(c: pg.Client): Promise<void> {
  await c.query("TRUNCATE document_locales, document_versions, document_relations, documents, media_usage, content_fields, components, content_types CASCADE");
  await c.query("DELETE FROM schema_versions WHERE owner_kind IN ('content_type','component')");
  await c.query("DELETE FROM api_tokens");
  await c.query("DELETE FROM rate_limits WHERE key LIKE 'public:%'");
  await c.query(
    `INSERT INTO locales (code, name, is_default, is_active) VALUES ('en', 'English', true, true)
     ON CONFLICT (code) DO UPDATE SET is_default = true, is_active = true`,
  );
}
