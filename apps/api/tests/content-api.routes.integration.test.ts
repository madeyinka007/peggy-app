/** T941 (US4): list, findOne and single-type routes (FR-019..FR-023). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type pg from "pg";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken, type TestToken } from "./helpers/token.js";
import { seedArticlesAndHomepage, type Seeded } from "./helpers/seed.js";

let c: pg.Client;
let t: TestToken;
let s: Seeded;
const app = buildTestApp();
const get = (p: string) => request(app).get(p).set("Authorization", bearer(t));

beforeAll(async () => {
  c = await rawClient();
  await resetContent(c);
  s = await seedArticlesAndHomepage(c);
  t = await createTestToken(c);
});
afterAll(async () => { await c.end(); });

describe("content API routes (US4)", () => {
  it("GET /:slug lists published items in the flat Strapi shape", async () => {
    const res = await get("/api/v1/public/articles");
    expect(res.status).toBe(200);
    expect(res.body.meta.pagination).toEqual({ page: 1, pageSize: 25, pageCount: 1, total: 1 });
    expect(res.body.data).toHaveLength(1);
    const item = res.body.data[0];
    expect(Object.keys(item)).toEqual(["id", "documentId", "title", "body", "views", "meta", "createdAt", "updatedAt", "publishedAt", "locale"]);
    expect(item).toMatchObject({ documentId: s.publishedId, title: "Published", views: 3, meta: { a: 1 }, locale: "en" });
    expect(item).not.toHaveProperty("attributes");
  });

  it("GET /:slug/:documentId returns one item, case-insensitive id", async () => {
    const res = await get(`/api/v1/public/articles/${s.publishedId.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(res.body.data.documentId).toBe(s.publishedId);
    expect(res.body.meta).toEqual({});
  });

  it("detail: draft → 404, unknown → 404, non-UUID → 400, list params → 400", async () => {
    expect((await get(`/api/v1/public/articles/${s.draftId}`)).status).toBe(404);
    expect((await get("/api/v1/public/articles/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await get("/api/v1/public/articles/123")).status).toBe(400);
    const r = await get(`/api/v1/public/articles/${s.publishedId}?filters[title]=x`);
    expect(r.status).toBe(400);
    expect(r.body.error.details.errors[0].path).toEqual(["filters"]);
  });

  it("detail honours fields and locale", async () => {
    const r = await get(`/api/v1/public/articles/${s.publishedId}?fields=title&locale=en`);
    expect(r.body.data).toEqual({ id: expect.any(String), documentId: s.publishedId, title: "Published" });
  });

  it("single type returns one object, not a list; /:id under it is 404", async () => {
    const res = await get("/api/v1/public/homepage");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(false);
    expect(res.body.data).toMatchObject({ documentId: s.singlePublishedId, headline: "Welcome" });
    expect(res.body.meta).not.toHaveProperty("pagination");
    expect((await get(`/api/v1/public/homepage/${s.singlePublishedId}`)).status).toBe(404);
    expect((await get("/api/v1/public/homepage?pagination[page]=1")).status).toBe(400);
  });

  it("locale with no published version → empty list / 404", async () => {
    await c.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('fr','French',false,true) ON CONFLICT (code) DO UPDATE SET is_active = true`);
    try {
      const list = await get("/api/v1/public/articles?locale=fr");
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
      expect((await get("/api/v1/public/homepage?locale=fr")).status).toBe(404);
    } finally {
      await c.query("DELETE FROM locales WHERE code = 'fr'");
    }
  });
});
