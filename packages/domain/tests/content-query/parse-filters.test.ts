/** T925 (US1): filters → FilterNode. */
import { describe, it, expect } from "vitest";
import { parseContentQuery } from "../../src/content-query/index.js";
import type { FilterNode } from "../../src/content-query/index.js";
import { issuesOf, schema } from "./fixtures.js";

const S = schema();
const f = (filters: unknown): FilterNode | null => parseContentQuery({ filters }, S, { route: "list" }).filter;
const leaf = (name: string, op: string, value: unknown, source = "content") =>
  expect.objectContaining({ kind: "leaf", op, value, field: expect.objectContaining({ name, source }) });

describe("parseFilters", () => {
  it("bare value means $eq, bare list means $in", () => {
    expect(f({ title: "Hello" })).toEqual(leaf("title", "$eq", "Hello"));
    expect(f({ views: ["1", "2"] })).toEqual(leaf("views", "$in", [1, 2]));
  });

  it("several fields AND together; several operators on one field AND together", () => {
    expect(f({ title: "a", views: { $gt: "1", $lt: "9" } })).toEqual({
      kind: "and",
      children: [leaf("title", "$eq", "a"), { kind: "and", children: [leaf("views", "$gt", 1), leaf("views", "$lt", 9)] }],
    });
  });

  it("nested $and / $or / $not at top level and at field level", () => {
    const node = f({
      $and: [
        { $or: [{ title: { $containsi: "x" } }, { featured: "true" }] },
        { $not: { views: { $lte: "3" } } },
      ],
      title: { $not: { $eq: "skip" } },
    });
    expect(node).toEqual({
      kind: "and",
      children: [
        {
          kind: "and",
          children: [
            { kind: "or", children: [leaf("title", "$containsi", "x"), leaf("featured", "$eq", true)] },
            { kind: "not", child: leaf("views", "$lte", 3) },
          ],
        },
        { kind: "not", child: leaf("title", "$eq", "skip") },
      ],
    });
    expect(f({ title: { $or: [{ $eq: "a" }, { $eq: "b" }] } })).toEqual({
      kind: "or", children: [leaf("title", "$eq", "a"), leaf("title", "$eq", "b")],
    });
  });

  it("logical operators accept index-keyed objects (qs past arrayLimit)", () => {
    expect(f({ $or: { "0": { title: "a" }, "1": { title: "b" } } })).toEqual({
      kind: "or", children: [leaf("title", "$eq", "a"), leaf("title", "$eq", "b")],
    });
  });

  it("keeps empty $in / $notIn as nodes", () => {
    expect(f({ title: { $in: [] } })).toEqual(leaf("title", "$in", []));
    expect(f({ title: { $notIn: [] } })).toEqual(leaf("title", "$notIn", []));
  });

  it("system fields", () => {
    const id = "1ba4b42a-e2cf-4c17-969d-d46a8e8c4b90";
    expect(f({ documentId: id })).toEqual(leaf("documentId", "$eq", id, "system"));
    expect(f({ createdAt: { $gte: "2026-01-01" } })).toEqual(leaf("createdAt", "$gte", "2026-01-01", "system"));
    expect(f({ locale: "en" })).toEqual(leaf("locale", "$eq", "en", "system"));
    expect(issuesOf(() => f({ documentId: "nope" }))[0]?.message).toMatch(/UUID/);
    expect(issuesOf(() => f({ documentId: { $contains: "1b" } }))[0]?.message).toMatch(/not supported on "documentId"/);
    expect(issuesOf(() => f({ id: "x" }))[0]?.message).toMatch(/not filterable/);
  });

  it("empty filters object and empty logical lists produce no filter", () => {
    expect(f({})).toBeNull();
    expect(f({ $or: [] })).toBeNull();
  });

  it("rejects unknown operators, fields and nesting with paths", () => {
    expect(issuesOf(() => f({ title: { $containz: "a" } }))).toEqual([
      { path: ["filters", "title", "$containz"], message: 'Unsupported operator "$containz"' },
    ]);
    expect(issuesOf(() => f({ nope: "x" }))[0]?.path).toEqual(["filters", "nope"]);
    expect(issuesOf(() => f({ $eq: "x" }))[0]?.message).toMatch(/must be applied to a field/);
    expect(issuesOf(() => f({ $foo: "x" }))[0]?.message).toMatch(/Unsupported operator/);
    expect(issuesOf(() => f({ title: { name: "x" } }))[0]?.message).toMatch(/Nested filtering/);
    expect(issuesOf(() => f({ $or: "x" }))[0]?.message).toMatch(/expects a list/);
    expect(issuesOf(() => f("title"))[0]?.message).toMatch(/Expected an object/);
    expect(issuesOf(() => f({ $or: [{ nope: "1" }] }))[0]?.path).toEqual(["filters", "$or", "0", "nope"]);
  });

  it("rejects filters on non-filterable types (FR-012)", () => {
    for (const name of ["author", "cover", "seo", "blocks", "meta", "odd"]) {
      expect(issuesOf(() => f({ [name]: "x" }))[0]?.message).toMatch(/not filterable/);
    }
  });

  it("rejects operators not allowed for the type", () => {
    expect(issuesOf(() => f({ featured: { $gt: "1" } }))[0]?.message).toMatch(/not supported on field "featured"/);
    expect(issuesOf(() => f({ views: { $contains: "1" } }))[0]?.message).toMatch(/not supported/);
  });

  it("enforces depth, condition and $in limits", () => {
    let deep: unknown = { title: "x" };
    for (let i = 0; i < 6; i++) deep = { $not: deep };
    expect(issuesOf(() => f(deep))[0]?.message).toMatch(/deeper than 5/);
    let ok: unknown = { title: "x" };
    for (let i = 0; i < 5; i++) ok = { $not: ok };
    expect(f(ok)).not.toBeNull();

    const many = { $or: Array.from({ length: 51 }, (_, i) => ({ title: String(i) })) };
    expect(issuesOf(() => f(many)).map((i) => i.message)).toEqual(["Filters contain more than 50 conditions"]);
    expect(f({ $or: Array.from({ length: 50 }, (_, i) => ({ title: String(i) })) })).not.toBeNull();

    expect(issuesOf(() => f({ title: { $in: Array.from({ length: 101 }, String) } }))[0]?.message).toMatch(/at most 100/);
  });

  it("reports a coercion error with its path", () => {
    expect(issuesOf(() => f({ views: { $gt: "abc" } }))).toEqual([
      { path: ["filters", "views", "$gt"], message: 'Expected a number, got "abc"' },
    ]);
  });
});
