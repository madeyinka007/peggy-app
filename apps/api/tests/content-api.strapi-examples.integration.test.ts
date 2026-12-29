/**
 * T954 / SC-902: query examples modeled on Strapi v5's REST API docs
 * (docs.strapi.io/cms/api/rest — Filters, Sort & Pagination, Populate &
 * Field Selection, Locale), run against a fixed seed dataset. Expected
 * results follow Strapi's documented behavior except for the documented
 * differences in contracts/content-api.md: `id` is a UUID (so the docs'
 * `filters[id][$in]` example uses documentId), relation/deep filters are
 * out of scope (stripped from the "complex filtering" example), and
 * populate is accepted but not expanded.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type pg from "pg";
import { createContentType, createField, createDocument, publishDocument } from "@peggy/auth";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken, type TestToken } from "./helpers/token.js";

type Key = "hobbit" | "dune" | "emma" | "ulysses" | "beloved" | "dracula" | "prince";
const BOOKS: [Key, string, Record<string, unknown>][] = [
  ["hobbit", "en", { title: "The Hobbit", slug: "hobbit", date: "2020-01-01", pages: 310, available: true, description: "A hobbit adventure" }],
  ["dune", "en", { title: "Dune", slug: "dune", date: "2020-01-02", pages: 412, available: false, description: "Desert planet" }],
  ["emma", "en", { title: "Emma", slug: "emma", date: "2021-05-10", pages: 474, available: true }],
  ["ulysses", "en", { title: "Ulysses", slug: "ulysses", date: "2022-02-02", pages: 730, available: false, description: "Dublin day" }],
  ["beloved", "en", { title: "Beloved", slug: "beloved", date: "2019-09-09", pages: 324, available: true, description: "A haunting" }],
  ["dracula", "en", { title: "Dracula", slug: "dracula", date: "2020-01-01", pages: 418, available: true, description: "Vampire tale" }],
  ["prince", "fr", { title: "Le Petit Prince", slug: "petit-prince", date: "1943-04-06", pages: 96, available: true }],
];

let c: pg.Client;
let t: TestToken;
const ids = {} as Record<Key, string>;
const app = buildTestApp();

beforeAll(async () => {
  c = await rawClient();
  await resetContent(c);
  await c.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('fr','French',false,true) ON CONFLICT (code) DO UPDATE SET is_active = true`);
  const ct = await createContentType({ name: "book", kind: "collection", collectionSlug: "books", displayName: "Book", isLocalized: true });
  const fields: [string, string][] = [["title", "text"], ["slug", "uid"], ["date", "date"], ["pages", "number"], ["available", "boolean"], ["description", "text"]];
  for (const [i, [name, fieldType]] of fields.entries()) await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
  for (const [key, locale, data] of BOOKS) {
    const d = (await createDocument({ contentTypeId: ct.id, locale, data })) as { id: string };
    await publishDocument(d.id, locale);
    const { rows } = await c.query<{ document_id: string }>("SELECT document_id FROM documents WHERE id = $1", [d.id]);
    ids[key] = rows[0]!.document_id;
  }
  t = await createTestToken(c);
});
afterAll(async () => {
  await c.query("DELETE FROM locales WHERE code = 'fr'").catch(() => undefined);
  await c.end();
});

interface Example {
  doc: string;            // Strapi docs section the example comes from
  query: () => string;
  expect: Key[];          // expected rows; order checked only when the query sorts
  meta?: Record<string, unknown>;
  keys?: string[];
}

const EXAMPLES: Example[] = [
  { doc: "Filters › $eq (\"Find users having 'John' as first name\")", query: () => "filters[title][$eq]=Dune", expect: ["dune"] },
  { doc: "Filters › operator table › $eqi", query: () => "filters[title][$eqi]=dune", expect: ["dune"] },
  { doc: "Filters › $in (\"Find multiple restaurants with ids 3, 6, 8\"; documentId for UUID ids)", query: () => `filters[documentId][$in][0]=${ids.emma}&filters[documentId][$in][1]=${ids.beloved}`, expect: ["emma", "beloved"] },
  { doc: "Filters › Complex filtering (\"books with 2 possible dates\"; relation part out of scope)", query: () => "filters[$or][0][date][$eq]=2020-01-01&filters[$or][1][date][$eq]=2020-01-02", expect: ["hobbit", "dune", "dracula"] },
  { doc: "Filters › operator table › $containsi", query: () => "filters[title][$containsi]=DU", expect: ["dune"] },
  { doc: "Filters › operator table › $startsWith", query: () => "filters[title][$startsWith]=D", expect: ["dune", "dracula"] },
  { doc: "Filters › operator table › $between", query: () => "filters[pages][$between][0]=400&filters[pages][$between][1]=500", expect: ["dune", "emma", "dracula"] },
  { doc: "Filters › operator table › $null", query: () => "filters[description][$null]=true", expect: ["emma"] },
  { doc: "Filters › operator table › $eq on boolean", query: () => "filters[available][$eq]=false", expect: ["dune", "ulysses"] },
  { doc: "Filters › operator table › $not", query: () => "filters[$not][pages][$lt]=400", expect: ["dune", "emma", "ulysses", "dracula"] },
  { doc: "Filters › operator table › $and", query: () => "filters[$and][0][available]=true&filters[$and][1][date][$gte]=2020-01-01", expect: ["hobbit", "emma", "dracula"] },
  { doc: "Sort & Pagination › Sorting › sort=title (default asc)", query: () => "sort=title", expect: ["beloved", "dracula", "dune", "emma", "hobbit", "ulysses"] },
  { doc: "Sort & Pagination › Sorting › sort[0]=…:desc&sort[1]=…:asc", query: () => "sort[0]=date:desc&sort[1]=title:asc", expect: ["ulysses", "emma", "dune", "dracula", "hobbit", "beloved"] },
  { doc: "Sort & Pagination › Sorting › comma form sort=a:desc", query: () => "sort=pages:desc", expect: ["ulysses", "emma", "dracula", "dune", "beloved", "hobbit"] },
  { doc: "Sort & Pagination › Pagination by page", query: () => "sort=title&pagination[page]=2&pagination[pageSize]=2", expect: ["dune", "emma"], meta: { pagination: { page: 2, pageSize: 2, pageCount: 3, total: 6 } } },
  { doc: "Sort & Pagination › Pagination by offset", query: () => "sort=title&pagination[start]=4&pagination[limit]=2", expect: ["hobbit", "ulysses"], meta: { pagination: { start: 4, limit: 2, total: 6 } } },
  { doc: "Sort & Pagination › Pagination by page › withCount=false", query: () => "sort=title&pagination[pageSize]=2&pagination[withCount]=false", expect: ["beloved", "dracula"], meta: { pagination: { page: 1, pageSize: 2 } } },
  { doc: "Populate & Field Selection › Field selection", query: () => "filters[title]=Emma&fields[0]=title&fields[1]=pages", expect: ["emma"], keys: ["id", "documentId", "title", "pages"] },
  { doc: "Locale › Get all documents in a specific locale", query: () => "locale=fr", expect: ["prince"] },
  { doc: "Populate & Field Selection › populate=* (accepted, not expanded)", query: () => "populate=*", expect: ["hobbit", "dune", "emma", "ulysses", "beloved", "dracula"], meta: { notices: ["populate is not yet supported; relations and media are returned unexpanded"] } },
];

describe("Strapi v5 documentation examples (SC-902)", () => {
  it("has at least 15 examples", () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(15);
  });

  it.each(EXAMPLES.map((e) => [e.doc, e] as const))("%s", async (_doc, ex) => {
    const res = await request(app).get(`/api/v1/public/books?${ex.query()}`).set("Authorization", bearer(t));
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
    const got = res.body.data.map((i: { documentId: string }) => byId[i.documentId]);
    // Only examples with an explicit sort assert order: documents created in
    // the same instant tie on createdAt and break the tie by random UUID.
    if (/(^|&)sort/.test(ex.query())) expect(got).toEqual(ex.expect);
    else expect([...got].sort()).toEqual([...ex.expect].sort());
    if (ex.meta) expect(res.body.meta).toMatchObject(ex.meta);
    if (ex.keys) expect(Object.keys(res.body.data[0])).toEqual(ex.keys);
  });
});
