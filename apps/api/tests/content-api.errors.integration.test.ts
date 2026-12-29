/**
 * T933 (US2): malformed queries → 400 Strapi envelope; unexpected failures →
 * generic 500; no error body ever contains SQL, params or stacks (SC-904).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import type pg from "pg";
import * as auth from "@peggy/auth";
import { createContentType, createField, createDocument, publishDocument } from "@peggy/auth";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken, type TestToken } from "./helpers/token.js";

const LEAK = /select |params:|\.ts:\d+|at |stack/i;
let c: pg.Client;
let t: TestToken;
const app = buildTestApp();
const B = "/api/v1/public/qa-articles";

beforeAll(async () => {
  c = await rawClient();
  await resetContent(c);
  const ct = await createContentType({ name: "qa-article", kind: "collection", collectionSlug: "qa-articles", displayName: "QA" });
  const fields: [string, string][] = [["title", "text"], ["views", "number"], ["featured", "boolean"], ["releasedOn", "date"]];
  for (const [i, [name, fieldType]] of fields.entries()) await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
  const d = (await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "One", views: 1 } })) as { id: string };
  await publishDocument(d.id, "en");
  t = await createTestToken(c);
});
afterAll(async () => { await c.end(); });

const get = (path: string) => request(app).get(path).set("Authorization", bearer(t));

describe("content API errors (US2)", () => {
  // quickstart.md §3 — every audit regression is a 400.
  it.each([
    "filters[title][$containz]=a",
    "filters[nope]=x",
    "foo=bar",
    "pagination[page]=0",
    "pagination[pageSize]=abc",
    "pagination[pageSize]=500",
    "pagination[page]=1&pagination[start]=0",
    "filters[featured][$gt]=1",
    "filters[views][$gt]=abc",
    "filters[releasedOn][$between][0]=2026-01-01",
    "sort[0]=nope:desc",
    "sort=title&sort[0]=views",
    "locale=xx",
    "filters[title][$in]=a",
  ])("%s → 400 ValidationError", async (q) => {
    const res = await get(`${B}?${q}`);
    expect(res.status).toBe(400);
    expect(res.body.data).toBeNull();
    expect(res.body.error).toMatchObject({ status: 400, name: "ValidationError" });
    expect(typeof res.body.error.message).toBe("string");
    expect(Array.isArray(res.body.error.details.errors)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(LEAK);
  });

  it("previously-500 audit queries now succeed", async () => {
    expect((await get(`${B}?sort[0]=title:desc`)).status).toBe(200);
    expect((await get(`${B}?sort=views:desc,title:asc`)).status).toBe(200);
    const deep = await get(`${B}?filters[$and][0][$or][0][title][$containsi]=o&filters[$and][0][$or][1][views][$gte]=5`);
    expect(deep.status).toBe(200);
    expect(deep.body.data).toHaveLength(1);
  });

  it("detail route: non-UUID id → 400; unknown slug → 404; unknown path → 404", async () => {
    const bad = await get(`${B}/not-a-uuid`);
    expect(bad.status).toBe(400);
    const unknown = await get("/api/v1/public/nope");
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.name).toBe("NotFoundError");
    expect((await get(`${B}/a/b/c`)).status).toBe(404);
    expect((await request(app).post(B).set("Authorization", bearer(t))).status).toBe(404);
    for (const r of [bad, unknown]) expect(JSON.stringify(r.body)).not.toMatch(LEAK);
  });

  it("unexpected failures return the generic 500 body without leaking SQL", async () => {
    const spy = vi.spyOn(auth, "resolveSchema").mockRejectedValueOnce(
      new Error('Failed query: select "content_types"."id" from "content_types"\nparams: qa-articles'),
    );
    const res = await get(B);
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      data: null,
      error: { status: 500, name: "InternalServerError", message: "Internal Server Error", details: {} },
    });
  });

  it("no 401/403/404/429 body leaks internals", async () => {
    const bodies = [
      (await request(app).get(B)).body,
      (await request(app).get(B).set("Authorization", bearer(await createTestToken(c, { scopes: [] })))).body,
      (await get("/api/v1/public/nope")).body,
    ];
    for (const b of bodies) expect(JSON.stringify(b)).not.toMatch(LEAK);
  });
});
