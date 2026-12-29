/**
 * T926 (US1): every filter operator through real SQL on peggy_test
 * (FR-005..FR-012, FR-024, SC-901).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { createContentType, createField, createDocument, publishDocument } from "./index.js";
import { queryList } from "./test-support/content-api.js";

let raw: pg.Client;
const ids: Record<string, string> = {};

const docs: Record<string, Record<string, unknown>> = {
  a: { title: "Launch day", views: 9, featured: true, releasedOn: "2026-01-15", slug: "a" },
  b: { title: "launch recap", views: 10, featured: false, releasedOn: "2026-03-01", slug: "b" },
  c: { title: "100% growth", views: 100, featured: false, releasedOn: "2026-06-30", slug: "c" },
  d: { title: "100 ways", views: 2, featured: true, releasedOn: "2026-07-01", slug: "d" },
  e: { title: "under_score", featured: false, slug: "e" }, // no views, no releasedOn
  f: { title: "Zeta", views: 50, featured: true, releasedOn: "2025-12-31", slug: "f", legacy: "stray" },
};

beforeAll(async () => {
  raw = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await raw.connect();
  await raw.query("TRUNCATE document_locales, document_versions, document_relations, documents, media_usage, content_fields, components, content_types CASCADE");
  await raw.query("DELETE FROM schema_versions WHERE owner_kind IN ('content_type','component')");
  await raw.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('en','English',true,true)
    ON CONFLICT (code) DO UPDATE SET is_default = true, is_active = true`);
  const ct = await createContentType({ name: "qa-article", kind: "collection", collectionSlug: "qa-articles", displayName: "QA" });
  const fields: [string, string][] = [["title", "text"], ["views", "number"], ["featured", "boolean"], ["releasedOn", "date"], ["slug", "uid"]];
  for (const [i, [name, fieldType]] of fields.entries()) {
    await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
  }
  for (const [key, data] of Object.entries(docs)) {
    const d = (await createDocument({ contentTypeId: ct.id, locale: "en", data })) as { id: string };
    await publishDocument(d.id, "en");
    const { rows } = await raw.query<{ document_id: string }>("SELECT document_id FROM documents WHERE id = $1", [d.id]);
    ids[key] = rows[0]!.document_id;
  }
  // Two draft-only documents that match almost every filter below.
  await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "Launch draft", views: 10, featured: true, releasedOn: "2026-02-01", slug: "x" } });
  await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "100% draft", views: 100, featured: false, slug: "y" } });
});
afterAll(async () => { await raw.end(); });

async function match(filters: Record<string, unknown>): Promise<string[]> {
  const r = await queryList("qa-articles", { filters, pagination: { pageSize: "100" } });
  const byId = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  const keys = r.data.map((i) => byId[i.documentId as string]);
  expect(keys).not.toContain(undefined); // a draft would map to undefined
  return keys.sort() as string[];
}

describe("filter operators (US1)", () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ["$eq", { title: { $eq: "Zeta" } }, ["f"]],
    ["bare value", { title: "Zeta" }, ["f"]],
    ["$eqi", { title: { $eqi: "zeta" } }, ["f"]],
    ["$ne (includes missing)", { views: { $ne: "10" } }, ["a", "c", "d", "e", "f"]],
    ["$nei", { title: { $nei: "ZETA" } }, ["a", "b", "c", "d", "e"]],
    ["$lt numeric", { views: { $lt: "10" } }, ["a", "d"]],
    ["$lte", { views: { $lte: "10" } }, ["a", "b", "d"]],
    ["$gt numeric (10 > 9, not text)", { views: { $gt: "9" } }, ["b", "c", "f"]],
    ["$gte", { views: { $gte: "50" } }, ["c", "f"]],
    ["$in", { views: { $in: ["2", "100"] } }, ["c", "d"]],
    ["bare list", { slug: ["a", "b"] }, ["a", "b"]],
    ["$notIn (includes missing)", { views: { $notIn: ["2", "100"] } }, ["a", "b", "e", "f"]],
    ["$in []", { views: { $in: [] } }, []],
    ["$notIn []", { views: { $notIn: [] } }, ["a", "b", "c", "d", "e", "f"]],
    ["$contains case-sensitive", { title: { $contains: "aunch" } }, ["a", "b"]],
    ["$contains literal %", { title: { $contains: "100%" } }, ["c"]],
    ["$contains literal _", { title: { $contains: "r_s" } }, ["e"]],
    ["$contains vs case", { title: { $contains: "Launch" } }, ["a"]],
    ["$containsi", { title: { $containsi: "LAUNCH" } }, ["a", "b"]],
    ["$notContains", { title: { $notContains: "aunch" } }, ["c", "d", "e", "f"]],
    ["$notContainsi", { title: { $notContainsi: "LAUNCH" } }, ["c", "d", "e", "f"]],
    ["$startsWith", { title: { $startsWith: "100" } }, ["c", "d"]],
    ["$startsWithi", { title: { $startsWithi: "LAUNCH" } }, ["a", "b"]],
    ["$endsWith", { title: { $endsWith: "day" } }, ["a"]],
    ["$endsWithi", { title: { $endsWithi: "RECAP" } }, ["b"]],
    ["$null", { views: { $null: "true" } }, ["e"]],
    ["$null false", { views: { $null: "false" } }, ["a", "b", "c", "d", "f"]],
    ["$notNull", { releasedOn: { $notNull: "true" } }, ["a", "b", "c", "d", "f"]],
    ["$between dates inclusive", { releasedOn: { $between: ["2026-01-15", "2026-06-30"] } }, ["a", "b", "c"]],
    ["$between numbers", { views: { $between: ["9", "50"] } }, ["a", "b", "f"]],
    ["date $lt", { releasedOn: { $lt: "2026-01-01" } }, ["f"]],
    ["boolean $eq", { featured: "true" }, ["a", "d", "f"]],
    ["$or", { $or: [{ title: { $containsi: "launch" } }, { views: { $gte: "100" } }] }, ["a", "b", "c"]],
    ["$and nested $or", { $and: [{ $or: [{ featured: "true" }, { views: "10" }] }, { views: { $lt: "50" } }] }, ["a", "b", "d"]],
    ["$not includes missing", { $not: { views: { $gt: "5" } } }, ["d", "e"]],
    ["field-level $not", { title: { $not: { $startsWith: "100" } } }, ["a", "b", "e", "f"]],
  ])("%s", async (_name, filters, expected) => {
    expect(await match(filters)).toEqual(expected);
  });

  it("filters on system fields", async () => {
    expect(await match({ documentId: ids.c })).toEqual(["c"]);
    expect(await match({ documentId: { $in: [ids.a, ids.b] } })).toEqual(["a", "b"]);
    expect(await match({ createdAt: { $gt: "2000-01-01" } })).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(await match({ publishedAt: { $lt: "2000-01-01" } })).toEqual([]);
    expect(await match({ locale: "en" })).toHaveLength(6);
  });

  it("returns flat items and drops keys with no field row", async () => {
    const r = await queryList("qa-articles", { filters: { slug: "f" } });
    const item = r.data[0]!;
    expect(Object.keys(item)).toEqual(["id", "documentId", "title", "views", "featured", "releasedOn", "slug", "createdAt", "updatedAt", "publishedAt", "locale"]);
    expect(item).not.toHaveProperty("legacy");
    expect(item.title).toBe("Zeta");
    expect(item.locale).toBe("en");
    expect(typeof item.publishedAt).toBe("string");
  });

  it("never returns draft-only documents", async () => {
    const r = await queryList("qa-articles", { pagination: { pageSize: "100" } });
    expect(r.data).toHaveLength(6);
    expect(r.meta.pagination.total).toBe(6);
  });
});

describe("datetime filters are independent of the session TimeZone (code review)", () => {
  it("system and content date filters give the same rows on a non-UTC session", async () => {
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { initContentApi } = await import("./content-api.js");
    const { createDbClient } = await import("@peggy/db");
    const ny = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: "-c TimeZone=America/New_York" });
    const restore = createDbClient(process.env.DATABASE_URL!);
    try {
      const base = await queryList("qa-articles", { filters: { slug: "a" } });
      const created = new Date(base.data[0]!.createdAt as string);
      const iso = (ms: number) => new Date(created.getTime() + ms).toISOString();
      const noOffset = (ms: number) => iso(ms).replace("Z", ""); // "2026-…T…:…:….sss" → UTC
      initContentApi(drizzle(ny), { maxPageSize: 100 });
      const tz = await ny.query("SHOW TimeZone");
      expect(tz.rows[0].TimeZone).toBe("America/New_York");

      expect(await match({ slug: "a", createdAt: { $lt: iso(1000) } })).toEqual(["a"]);
      expect(await match({ slug: "a", createdAt: { $gt: iso(-1000) } })).toEqual(["a"]);
      expect(await match({ slug: "a", createdAt: { $lt: iso(-1000) } })).toEqual([]);
      expect(await match({ slug: "a", createdAt: { $between: [noOffset(-1000), noOffset(1000)] } })).toEqual(["a"]);
      expect(await match({ slug: "a", publishedAt: { $gte: iso(-1000) } })).toEqual(["a"]);
      // Content date field: "2026-01-15" means UTC midnight on both sides.
      expect(await match({ releasedOn: { $eq: "2026-01-15" } })).toEqual(["a"]);
      expect(await match({ releasedOn: { $gte: "2026-01-15T00:00:00Z", $lt: "2026-01-15T00:00:01Z" } })).toEqual(["a"]);
    } finally {
      initContentApi(restore.db, { maxPageSize: 100 });
      await ny.end();
    }
  });
});
