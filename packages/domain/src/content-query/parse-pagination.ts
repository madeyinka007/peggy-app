/** `pagination` → Pagination (FR-016..FR-018, research R-08). */
import type { Pagination, SchemaDescriptor, ValidationIssue } from "./types.js";
import { parseFlag } from "./operators.js";

export const DEFAULT_PAGE_SIZE = 25;
const KEYS = new Set(["page", "pageSize", "start", "limit", "withCount"]);
const INT_RE = /^\d{1,9}$/;

function int(raw: unknown, name: string, min: number, max: number, issues: ValidationIssue[]): number | undefined {
  if (raw === undefined) return undefined;
  const path = ["pagination", name];
  if (typeof raw !== "string" || !INT_RE.test(raw.trim())) {
    issues.push({ path, message: `pagination[${name}] must be an integer` });
    return undefined;
  }
  const n = Number(raw.trim());
  if (n < min || n > max) {
    issues.push({ path, message: `pagination[${name}] must be between ${min} and ${max}` });
    return undefined;
  }
  return n;
}

export function parsePagination(raw: unknown, schema: SchemaDescriptor, issues: ValidationIssue[]): Pagination {
  const defaultSize = Math.min(DEFAULT_PAGE_SIZE, schema.limits.maxPageSize);
  const fallback: Pagination = { mode: "page", page: 1, pageSize: defaultSize, withCount: true };
  if (raw === undefined) return fallback;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    issues.push({ path: ["pagination"], message: "pagination expects an object (e.g. pagination[page]=1)" });
    return fallback;
  }
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (!KEYS.has(k)) issues.push({ path: ["pagination", k], message: `Unknown pagination parameter "${k}"` });
  }
  const max = schema.limits.maxPageSize;
  let withCount = true;
  if (obj.withCount !== undefined) {
    const b = parseFlag(obj.withCount);
    if (b === undefined) issues.push({ path: ["pagination", "withCount"], message: "pagination[withCount] must be true or false" });
    else withCount = b;
  }
  const pageMode = obj.page !== undefined || obj.pageSize !== undefined;
  const offsetMode = obj.start !== undefined || obj.limit !== undefined;
  if (pageMode && offsetMode) {
    issues.push({ path: ["pagination"], message: "Use either page/pageSize or start/limit, not both" });
    return fallback;
  }
  if (offsetMode) {
    const start = int(obj.start, "start", 0, 1_000_000_000, issues) ?? 0;
    const limit = int(obj.limit, "limit", 1, max, issues) ?? defaultSize;
    return { mode: "offset", start, limit: Math.min(limit, max), withCount };
  }
  const page = int(obj.page, "page", 1, 1_000_000_000, issues) ?? 1;
  const pageSize = int(obj.pageSize, "pageSize", 1, max, issues) ?? defaultSize;
  return { mode: "page", page, pageSize, withCount };
}
