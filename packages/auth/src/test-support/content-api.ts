/**
 * Test helper: run a content-API list query end to end (schema → parse →
 * SQL) against the test database, the same path the HTTP router uses.
 */
import { createDbClient } from "@peggy/db";
import { parseContentQuery } from "@peggy/domain";
import { initContentApi, list, resolveSchema, type ListResult } from "../content-api.js";

let initialised = false;

export function ensureContentApi(maxPageSize = 100): void {
  if (initialised) return;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("missing DATABASE_URL");
  initContentApi(createDbClient(url).db, { maxPageSize });
  initialised = true;
}

/** `query` is the qs-parsed object (e.g. { filters: { title: { $eq: "x" } } }). */
export async function queryList(slug: string, query: Record<string, unknown> = {}): Promise<ListResult> {
  ensureContentApi();
  const schema = await resolveSchema(slug);
  if (!schema) throw new Error(`unknown content type ${slug}`);
  return list(schema, parseContentQuery(query, schema, { route: "list" }));
}
