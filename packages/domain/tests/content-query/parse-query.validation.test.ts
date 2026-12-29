/** T932 (US2): top-level validation, locale, aggregated issues. */
import { describe, it, expect } from "vitest";
import { ContentApiError, mixedFormParams, parseContentQuery, validationError } from "../../src/content-query/index.js";
import { issuesOf, schema } from "./fixtures.js";

const S = schema();
const parse = (q: unknown, route: "list" | "detail" = "list", rawQuery?: string) =>
  parseContentQuery(q, S, { route, ...(rawQuery !== undefined ? { rawQuery } : {}) });

describe("parseContentQuery", () => {
  it("applies defaults for an empty query", () => {
    expect(parse({})).toEqual({
      filter: null,
      sort: [{ field: { source: "system", name: "createdAt", type: "datetime" }, valueKind: "datetime", direction: "asc" }],
      pagination: { mode: "page", page: 1, pageSize: 25, withCount: true },
      fields: null,
      locale: "en",
      populateRequested: false,
    });
    expect(parse(null).locale).toBe("en");
  });

  it("rejects unknown top-level parameters by name", () => {
    expect(issuesOf(() => parse({ foo: "bar" }))).toEqual([{ path: ["foo"], message: 'Unknown query parameter "foo"' }]);
    expect(issuesOf(() => parse({ page: "2" }))[0]?.path).toEqual(["page"]);
  });

  it("rejects list-only parameters on the detail route", () => {
    for (const k of ["filters", "sort", "pagination"]) {
      expect(issuesOf(() => parse({ [k]: "x" }, "detail"))[0]?.message).toMatch(/not allowed when fetching a single document/);
    }
    expect(parse({ fields: "title", locale: "fr", populate: "*" }, "detail")).toMatchObject({ fields: ["title"], locale: "fr", populateRequested: true });
  });

  it("rejects wrong value shapes and type mismatches", () => {
    expect(issuesOf(() => parse({ filters: { title: { $in: "a" } } }))[0]?.message).toMatch(/list of values/);
    expect(issuesOf(() => parse({ filters: { views: { $between: ["1"] } } }))[0]?.message).toMatch(/exactly two/);
    expect(issuesOf(() => parse({ filters: { title: { $null: "maybe" } } }))[0]?.message).toMatch(/true or false/);
    expect(issuesOf(() => parse({ filters: { views: { $gt: "abc" } } }))[0]?.message).toMatch(/Expected a number/);
    expect(issuesOf(() => parse({ filters: { releasedOn: { $eq: "not-a-date" } } }))[0]?.message).toMatch(/ISO date/);
  });

  it("validates locale", () => {
    expect(parse({ locale: "fr" }).locale).toBe("fr");
    expect(issuesOf(() => parse({ locale: "de" }))[0]?.message).toMatch(/Unknown or inactive locale "de"/);
    expect(issuesOf(() => parse({ locale: ["en", "fr"] }))[0]?.message).toMatch(/single locale/);
    expect(issuesOf(() => parse({ locale: "" }))[0]?.path).toEqual(["locale"]);
  });

  it("reports several issues together in one error", () => {
    let err: ContentApiError | undefined;
    try {
      parse({ foo: "1", locale: "de", filters: { nope: "x" }, sort: "nope:asc", pagination: { page: "0" }, fields: "nope" });
    } catch (e) {
      err = e as ContentApiError;
    }
    expect(err?.status).toBe(400);
    expect(err?.name).toBe("ValidationError");
    expect(err?.message).toBe("6 validation errors");
    expect(err?.details.errors?.map((i) => i.path[0]).sort()).toEqual(["fields", "filters", "foo", "locale", "pagination", "sort"]);
  });

  it("detects a parameter given both plain and bracketed", () => {
    expect(mixedFormParams("sort=a&sort[0]=b&x=1")).toEqual(["sort"]);
    expect(mixedFormParams("sort%5B0%5D=a&sort=b")).toEqual(["sort"]);
    expect(mixedFormParams("filters[a]=1&&sort=b")).toEqual([]);
    expect(mixedFormParams("%E0%A4%A=1")).toEqual([]);
    expect(issuesOf(() => parse({ sort: ["a", "b"] }, "list", "sort=title&sort[0]=views"))[0]?.message).toMatch(/both plain and bracket form/);
  });

  it("toBody is the Strapi envelope", () => {
    expect(validationError([{ path: ["x"], message: "bad" }]).toBody()).toEqual({
      data: null,
      error: { status: 400, name: "ValidationError", message: "bad", details: { errors: [{ path: ["x"], message: "bad" }] } },
    });
  });
});
