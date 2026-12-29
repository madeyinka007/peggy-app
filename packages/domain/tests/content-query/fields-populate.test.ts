/** T944 (US5): fields selection and populate acceptance. */
import { describe, it, expect } from "vitest";
import { parseContentQuery } from "../../src/content-query/index.js";
import { issuesOf, schema } from "./fixtures.js";

const S = schema();
const q = (query: Record<string, unknown>, route: "list" | "detail" = "list") => parseContentQuery(query, S, { route });

describe("fields", () => {
  it("accepts comma string, array and index-keyed forms, deduped", () => {
    expect(q({ fields: "title,views" }).fields).toEqual(["title", "views"]);
    expect(q({ fields: ["title", "views", "title"] }).fields).toEqual(["title", "views"]);
    expect(q({ fields: { "0": "title", "1": "meta" } }).fields).toEqual(["title", "meta"]);
    expect(q({ fields: " title , publishedAt " }).fields).toEqual(["title", "publishedAt"]);
  });

  it("allows system fields and json, richtext etc.", () => {
    expect(q({ fields: "createdAt,updatedAt,publishedAt,locale,documentId,id,meta,body" }).fields).toHaveLength(8);
  });

  it("rejects unknown, relational and malformed selections", () => {
    expect(issuesOf(() => q({ fields: "nope" }))[0]?.message).toMatch(/Invalid field "nope"/);
    for (const f of ["author", "cover", "seo", "blocks"]) {
      expect(issuesOf(() => q({ fields: f }))[0]?.message).toMatch(/cannot be selected/);
    }
    expect(issuesOf(() => q({ fields: "" }))[0]?.path[0]).toBe("fields");
    expect(issuesOf(() => q({ fields: "title," }))[0]?.path[0]).toBe("fields");
    expect(issuesOf(() => q({ fields: { title: true } }))[0]?.message).toMatch(/string or a list/);
    expect(issuesOf(() => q({ fields: [["title"]] }))[0]?.path[0]).toBe("fields");
  });

  it("is allowed on the detail route", () => {
    expect(q({ fields: "title" }, "detail").fields).toEqual(["title"]);
  });
});

describe("populate", () => {
  it.each([["*"], ["author"], ["author,cover"], [["author"]], [{ author: { fields: ["name"] } }], [{ author: "true" }]])(
    "accepts %j and flags it",
    (populate) => {
      expect(q({ populate }).populateRequested).toBe(true);
    },
  );

  it("absent populate is not flagged", () => {
    expect(q({}).populateRequested).toBe(false);
  });

  it("rejects an empty populate", () => {
    expect(issuesOf(() => q({ populate: "" }))[0]?.path[0]).toBe("populate");
  });
});
