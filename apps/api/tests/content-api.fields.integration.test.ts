/** T945 (US5): fields projection and populate notice (FR-020, FR-021). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type pg from "pg";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken, type TestToken } from "./helpers/token.js";
import { seedArticlesAndHomepage } from "./helpers/seed.js";

let c: pg.Client;
let t: TestToken;
const app = buildTestApp();
const get = (p: string) => request(app).get(p).set("Authorization", bearer(t));
const NOTICE = "populate is not yet supported; relations and media are returned unexpanded";

beforeAll(async () => {
  c = await rawClient();
  await resetContent(c);
  await seedArticlesAndHomepage(c);
  t = await createTestToken(c);
});
afterAll(async () => { await c.end(); });

describe("fields + populate (US5)", () => {
  it("fields limits the item to id, documentId and the selection", async () => {
    const r = await get("/api/v1/public/articles?fields[0]=title&fields[1]=publishedAt");
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data[0])).toEqual(["id", "documentId", "title", "publishedAt"]);
    const comma = await get("/api/v1/public/articles?fields=title,views");
    expect(Object.keys(comma.body.data[0])).toEqual(["id", "documentId", "title", "views"]);
  });

  it("fields on a relation or unknown field is a 400", async () => {
    expect((await get("/api/v1/public/articles?fields=author")).status).toBe(400);
    expect((await get("/api/v1/public/articles?fields=nope")).status).toBe(400);
  });

  it("populate is accepted, ignored and flagged in meta.notices", async () => {
    for (const q of ["populate=*", "populate[0]=author", "populate[author][fields][0]=name"]) {
      const r = await get(`/api/v1/public/articles?${q}`);
      expect(r.status).toBe(200);
      expect(r.body.meta.notices).toEqual([NOTICE]);
      expect(r.body.data[0].title).toBe("Published");
    }
    const single = await get("/api/v1/public/homepage?populate=*");
    expect(single.body.meta).toEqual({ notices: [NOTICE] });
    const none = await get("/api/v1/public/articles");
    expect(none.body.meta).not.toHaveProperty("notices");
  });
});
