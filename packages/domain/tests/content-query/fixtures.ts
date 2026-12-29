import type { SchemaDescriptor } from "../../src/content-query/index.js";
import { ContentApiError, DEFAULT_LIMITS } from "../../src/content-query/index.js";

export function schema(over: Partial<SchemaDescriptor> = {}): SchemaDescriptor {
  return {
    slug: "articles",
    kind: "collection",
    isLocalized: false,
    fields: {
      title: "text", body: "richtext", notes: "markdown", views: "number", score: "decimal",
      featured: "boolean", releasedOn: "date", publishedTime: "time", slug: "uid", meta: "json",
      author: "relation", cover: "media", seo: "component", blocks: "dynamiczone", odd: "futuretype",
    },
    limits: { ...DEFAULT_LIMITS, maxPageSize: 100 },
    locales: { codes: ["en", "fr"], default: "en" },
    ...over,
  };
}

/** Run fn, expect a ValidationError, return its issues. */
export function issuesOf(fn: () => unknown): { path: string[]; message: string }[] {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof ContentApiError)) throw e;
    if (e.status !== 400) throw new Error(`expected 400, got ${e.status}`);
    return e.details.errors ?? [];
  }
  throw new Error("expected a ValidationError");
}
