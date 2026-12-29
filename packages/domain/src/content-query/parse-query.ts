/**
 * Top-level content-API query parser (FR-002). Collects every issue across
 * all parameters and throws one ValidationError, so a client sees all
 * problems at once.
 */
import type { ContentQuery, SchemaDescriptor, ValidationIssue } from "./types.js";
import { validationError } from "./types.js";
import { parseFilters } from "./parse-filters.js";
import { parseSort } from "./parse-sort.js";
import { parsePagination } from "./parse-pagination.js";
import { parseFields, parsePopulate } from "./parse-fields.js";

export type ContentRoute = "list" | "detail";

const LIST_PARAMS = new Set(["filters", "sort", "pagination", "fields", "locale", "populate"]);
const DETAIL_PARAMS = new Set(["fields", "locale", "populate"]);

export interface ParseOptions {
  route: ContentRoute;
  /**
   * The raw query string (without "?"). Used only to detect a parameter given
   * both bare and bracketed (`sort=a&sort[0]=b`), which qs merges silently.
   */
  rawQuery?: string;
}

/** Top-level names that appear both as `name=` and `name[` in a raw query. */
export function mixedFormParams(rawQuery: string): string[] {
  const bare = new Set<string>();
  const bracketed = new Set<string>();
  for (const part of rawQuery.split("&")) {
    if (!part) continue;
    const key = safeDecode(part.split("=")[0] ?? "");
    const b = key.indexOf("[");
    if (b === -1) bare.add(key);
    else bracketed.add(key.slice(0, b));
  }
  return [...bare].filter((k) => bracketed.has(k));
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

export function parseContentQuery(raw: unknown, schema: SchemaDescriptor, opts: ParseOptions): ContentQuery {
  const issues: ValidationIssue[] = [];
  const q: Record<string, unknown> = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const allowed = opts.route === "detail" ? DETAIL_PARAMS : LIST_PARAMS;

  for (const key of Object.keys(q)) {
    if (allowed.has(key)) continue;
    if (LIST_PARAMS.has(key)) issues.push({ path: [key], message: `Parameter "${key}" is not allowed when fetching a single document` });
    else issues.push({ path: [key], message: `Unknown query parameter "${key}"` });
  }
  if (opts.rawQuery) {
    for (const k of mixedFormParams(opts.rawQuery)) {
      if (allowed.has(k)) issues.push({ path: [k], message: `Parameter "${k}" is given in both plain and bracket form` });
    }
  }

  const locale = parseLocale(q.locale, schema, issues);
  const filter = opts.route === "list" ? parseFilters(q.filters, schema, issues) : null;
  const sort = parseSort(opts.route === "list" ? q.sort : undefined, schema, issues);
  const pagination = parsePagination(opts.route === "list" ? q.pagination : undefined, schema, issues);
  const fields = parseFields(q.fields, schema, issues);
  const populateRequested = parsePopulate(q.populate, issues);

  if (issues.length > 0) throw validationError(issues);
  return { filter, sort, pagination, fields, locale, populateRequested };
}

function parseLocale(raw: unknown, schema: SchemaDescriptor, issues: ValidationIssue[]): string {
  if (raw === undefined) return schema.locales.default;
  if (typeof raw !== "string" || raw.trim() === "") {
    issues.push({ path: ["locale"], message: "locale expects a single locale code" });
    return schema.locales.default;
  }
  if (!schema.locales.codes.includes(raw)) {
    issues.push({ path: ["locale"], message: `Unknown or inactive locale "${raw}"` });
    return schema.locales.default;
  }
  return raw;
}
