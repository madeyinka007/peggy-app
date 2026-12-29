/** T937 (US3): typed multi-field sort, stable paging in both modes (SC-905). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { createContentType, createField, createDocument, publishDocument } from "./index.js";
import { queryList } from "./test-support/content-api.js";

let raw: pg.Client;
const all: string[] = [];

beforeAll(async () => {
  raw = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await raw.connect();
  await raw.query("TRUNCATE document_locales, document_versions, document_relations, documents, media_usage, content_fields, components, content_types CASCADE");
  await raw.query("DELETE FROM schema_versions WHERE owner_kind IN ('content_type','component')");
  await raw.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('en','English',true,true)
    ON CONFLICT (code) DO UPDATE SET is_default = true, is_active = true`);
  const ct = await createContentType({ name: "qa-sort", kind: "collection", collectionSlug: "qa-sort", displayName: "QA" });
  await createField({ contentTypeId: ct.id, name: "title", fieldType: "text", required: false, sortOrder: 1 });
  await createField({ contentTypeId: ct.id, name: "views", fieldType: "number", required: false, sortOrder: 2 });
  // 25 docs; views repeats (ties) and is missing on two; one value is 9 vs 10 (text order would flip them).
  for (let i = 0; i < 25; i++) {
    const data: Record<string, unknown> = { title: `t${String(i).padStart(2, "0")}` };
    if (i !== 3 && i !== 17) data.views = [9, 10, 2, 10, 9][i % 5];
    const d = (await createDocument({ contentTypeId: ct.id, locale: "en", data })) as { id: string };
    await publishDocument(d.id, "en");
  }
  const r = await queryList("qa-sort", { pagination: { pageSize: "100" } });
  all.push(...r.data.map((i) => i.documentId as string));
});
afterAll(async () => { await raw.end(); });

describe("sorting (US3)", () => {
  it("sorts numbers numerically with missing values last, ties broken by title", async () => {
    const r = await queryList("qa-sort", { sort: "views:asc,title:asc", pagination: { pageSize: "100" } });
    const views = r.data.map((i) => i.views ?? null);
    const present = views.filter((v) => v !== null) as number[];
    expect(present).toEqual([...present].sort((a, b) => a - b));
    expect(views.slice(-2)).toEqual([null, null]);
    const nines = r.data.filter((i) => i.views === 9).map((i) => i.title as string);
    expect(nines).toEqual([...nines].sort());
    const desc = await queryList("qa-sort", { sort: "views:desc", pagination: { pageSize: "100" } });
    expect(desc.data[0]?.views).toBe(10);
    expect(desc.data.slice(-2).map((i) => i.views ?? null)).toEqual([null, null]);
  });

  it("comma and array forms give identical order", async () => {
    const a = await queryList("qa-sort", { sort: "views:desc,title:asc", pagination: { pageSize: "100" } });
    const b = await queryList("qa-sort", { sort: ["views:desc", "title:asc"], pagination: { pageSize: "100" } });
    expect(a.data.map((i) => i.documentId)).toEqual(b.data.map((i) => i.documentId));
  });

  it("identical requests return identical order (tiebreaker)", async () => {
    const a = await queryList("qa-sort", { sort: "views", pagination: { pageSize: "100" } });
    const b = await queryList("qa-sort", { sort: "views", pagination: { pageSize: "100" } });
    expect(a.data.map((i) => i.documentId)).toEqual(b.data.map((i) => i.documentId));
  });
});

describe("pagination (US3)", () => {
  it("page mode walks every document exactly once", async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await queryList("qa-sort", { sort: "views:desc", pagination: { page: String(page), pageSize: "10" } });
      expect(r.meta.pagination).toEqual({ page, pageSize: 10, pageCount: 3, total: 25 });
      seen.push(...r.data.map((i) => i.documentId as string));
    }
    expect(seen).toHaveLength(25);
    expect(new Set(seen)).toEqual(new Set(all));
  });

  it("offset mode walks every document exactly once", async () => {
    const seen: string[] = [];
    for (let start = 0; start < 25; start += 10) {
      const r = await queryList("qa-sort", { sort: "views:desc", pagination: { start: String(start), limit: "10" } });
      expect(r.meta.pagination).toEqual({ start, limit: 10, total: 25 });
      seen.push(...r.data.map((i) => i.documentId as string));
    }
    expect(new Set(seen).size).toBe(25);
  });

  it("withCount=false omits total and pageCount; start past the end is empty", async () => {
    const r = await queryList("qa-sort", { pagination: { pageSize: "5", withCount: "false" } });
    expect(r.meta.pagination).toEqual({ page: 1, pageSize: 5 });
    expect(r.data).toHaveLength(5);
    const end = await queryList("qa-sort", { pagination: { start: "100", limit: "10" } });
    expect(end.data).toEqual([]);
    expect(end.meta.pagination.total).toBe(25);
  });

  it("pageCount is 0 when nothing matches", async () => {
    const r = await queryList("qa-sort", { filters: { title: "none" } });
    expect(r.meta.pagination).toEqual({ page: 1, pageSize: 25, pageCount: 0, total: 0 });
  });
});
