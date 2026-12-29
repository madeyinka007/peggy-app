/**
 * T947 (US6): HTTP draft-leak fixture — a hard CI gate (constitution VI).
 * Draft-only content must be invisible on every route, through every query
 * shape that could reach it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type pg from "pg";
import { createContentType, createField, createDocument, publishDocument, updateDocument } from "@peggy/auth";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken, type TestToken } from "./helpers/token.js";

let c: pg.Client;
let t: TestToken;
let draftId: string;
let editedId: string;
const app = buildTestApp();
const get = (p: string) => request(app).get(p).set("Authorization", bearer(t));

async function publicId(id: string): Promise<string> {
  const { rows } = await c.query<{ document_id: string }>("SELECT document_id FROM documents WHERE id = $1", [id]);
  return rows[0]!.document_id;
}

beforeAll(async () => {
  c = await rawClient();
  await resetContent(c);
  const ct = await createContentType({ name: "leak", kind: "collection", collectionSlug: "leaks", displayName: "Leak" });
  await createField({ contentTypeId: ct.id, name: "title", fieldType: "text", required: false, sortOrder: 1 });
  const draft = (await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "DRAFT-ONLY" } })) as { id: string };
  draftId = await publicId(draft.id);
  // Published, then edited: the unpublished edit must not show.
  const edited = (await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "LIVE" } })) as { id: string };
  await publishDocument(edited.id, "en");
  await updateDocument(edited.id, { locale: "en", data: { title: "DRAFT-EDIT" } });
  editedId = await publicId(edited.id);

  const single = await createContentType({ name: "draftsingle", kind: "single", collectionSlug: "draft-single", displayName: "DS" });
  await createField({ contentTypeId: single.id, name: "title", fieldType: "text", required: false, sortOrder: 1 });
  await createDocument({ contentTypeId: single.id, locale: "en", data: { title: "DRAFT-SINGLE" } });
  t = await createTestToken(c, { prefix: "sk_" });
});
afterAll(async () => { await c.end(); });

describe("draft-leak fixture (US6)", () => {
  it("list never returns drafts or unpublished edits, whatever the query", async () => {
    for (const q of ["", "?filters[title][$contains]=DRAFT", "?filters[documentId]=" + draftId,
      "?filters[$or][0][title]=DRAFT-ONLY&filters[$or][1][title]=DRAFT-EDIT", "?filters[publishedAt][$null]=true",
      "?sort=title:desc&pagination[pageSize]=100", "?pagination[start]=0&pagination[limit]=100"]) {
      const r = await get(`/api/v1/public/leaks${q}`);
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toMatch(/DRAFT/);
    }
    const all = await get("/api/v1/public/leaks");
    expect(all.body.data.map((i: { title: string }) => i.title)).toEqual(["LIVE"]);
    expect(all.body.meta.pagination.total).toBe(1);
  });

  it("detail: draft-only → 404; published-then-edited → the published version", async () => {
    expect((await get(`/api/v1/public/leaks/${draftId}`)).status).toBe(404);
    const r = await get(`/api/v1/public/leaks/${editedId}`);
    expect(r.status).toBe(200);
    expect(r.body.data.title).toBe("LIVE");
  });

  it("single type with only a draft → 404", async () => {
    const r = await get("/api/v1/public/draft-single");
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/DRAFT/);
  });
});
