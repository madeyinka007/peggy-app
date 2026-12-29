/** T936 (US3): sort + pagination parsing (FR-013..FR-018). */
import { describe, it, expect } from "vitest";
import { parseContentQuery, DEFAULT_SORT } from "../../src/content-query/index.js";
import { issuesOf, schema } from "./fixtures.js";

const S = schema();
const q = (query: Record<string, unknown>) => parseContentQuery(query, S, { route: "list" });
const keys = (query: Record<string, unknown>) => q(query).sort.map((k) => `${k.field.name}:${k.direction}`);

describe("sort", () => {
  it("string, comma list and array forms are equivalent; direction is case-insensitive", () => {
    expect(keys({ sort: "views:desc,title" })).toEqual(["views:desc", "title:asc"]);
    expect(keys({ sort: ["views:DESC", "title:asc"] })).toEqual(["views:desc", "title:asc"]);
    expect(keys({ sort: { "0": "views:desc", "1": "title" } })).toEqual(["views:desc", "title:asc"]);
    expect(keys({ sort: [" views:desc , title "] })).toEqual(["views:desc", "title:asc"]);
  });

  it("defaults to createdAt:asc; system fields are sortable", () => {
    expect(q({}).sort).toEqual([DEFAULT_SORT]);
    expect(keys({ sort: "publishedAt:desc,documentId" })).toEqual(["publishedAt:desc", "documentId:asc"]);
    expect(q({ sort: "views" }).sort[0]?.valueKind).toBe("number");
  });

  it("rejects unknown, unsortable, duplicate, malformed and too many keys", () => {
    expect(issuesOf(() => q({ sort: "nope" }))[0]?.message).toMatch(/Invalid sort field "nope"/);
    for (const f of ["author", "cover", "seo", "blocks", "meta", "body", "notes"]) {
      expect(issuesOf(() => q({ sort: f }))[0]?.message).toMatch(/not sortable/);
    }
    expect(issuesOf(() => q({ sort: "id" }))[0]?.message).toMatch(/not sortable/);
    expect(issuesOf(() => q({ sort: "title,title:desc" }))[0]?.message).toMatch(/Duplicate/);
    expect(issuesOf(() => q({ sort: "title:up" }))[0]?.message).toMatch(/Invalid sort entry/);
    expect(issuesOf(() => q({ sort: "title," }))[0]?.message).toMatch(/Invalid sort entry ""/);
    expect(issuesOf(() => q({ sort: "a,b,c,d,e,f" }))[0]?.message).toMatch(/at most 5/);
    expect(issuesOf(() => q({ sort: [{ title: "asc" }] }))[0]?.message).toMatch(/string or a list/);
    expect(issuesOf(() => q({ sort: { title: "asc" } }))[0]?.message).toMatch(/string or a list/);
  });
});

describe("pagination", () => {
  const p = (pagination: unknown) => q({ pagination }).pagination;

  it("page mode and defaults", () => {
    expect(p(undefined)).toEqual({ mode: "page", page: 1, pageSize: 25, withCount: true });
    expect(p({ page: "2", pageSize: "10" })).toEqual({ mode: "page", page: 2, pageSize: 10, withCount: true });
    expect(p({ page: "3" })).toEqual({ mode: "page", page: 3, pageSize: 25, withCount: true });
    expect(p({ pageSize: "100" })).toEqual({ mode: "page", page: 1, pageSize: 100, withCount: true });
  });

  it("offset mode and defaults", () => {
    expect(p({ start: "20", limit: "10" })).toEqual({ mode: "offset", start: 20, limit: 10, withCount: true });
    expect(p({ start: "5" })).toEqual({ mode: "offset", start: 5, limit: 25, withCount: true });
    expect(p({ limit: "7" })).toEqual({ mode: "offset", start: 0, limit: 7, withCount: true });
  });

  it("withCount", () => {
    expect(p({ withCount: "false" }).withCount).toBe(false);
    expect(p({ withCount: "true", start: "0" }).withCount).toBe(true);
    expect(p({ withCount: "0" }).withCount).toBe(false);
    expect(issuesOf(() => p({ withCount: "nah" }))[0]?.message).toMatch(/true or false/);
  });

  it("rejects invalid values, mixed modes and unknown keys", () => {
    for (const bad of [{ page: "0" }, { pageSize: "0" }, { pageSize: "abc" }, { pageSize: "101" }, { limit: "-1" },
      { limit: "0" }, { start: "-5" }, { page: "1.5" }, { page: ["1", "2"] }]) {
      expect(issuesOf(() => p(bad)).length).toBeGreaterThan(0);
    }
    expect(issuesOf(() => p({ page: "1", start: "0" }))[0]?.message).toMatch(/not both/);
    expect(issuesOf(() => p({ offset: "1" }))[0]?.message).toMatch(/Unknown pagination parameter "offset"/);
    expect(issuesOf(() => p("2"))[0]?.message).toMatch(/expects an object/);
    expect(issuesOf(() => p(["1"]))[0]?.message).toMatch(/expects an object/);
  });

  it("honours the configured max page size", () => {
    const small = schema({ limits: { ...S.limits, maxPageSize: 10 } });
    expect(parseContentQuery({}, small, { route: "list" }).pagination).toMatchObject({ pageSize: 10 });
    expect(() => parseContentQuery({ pagination: { pageSize: "11" } }, small, { route: "list" })).toThrow();
  });
});
