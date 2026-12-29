/**
 * Operator table and value coercion (research R-05, data-model.md).
 * Query-string values arrive as strings; they are coerced to the field's
 * comparison kind here so the SQL layer never sees unvalidated input.
 */
import type { Operator, TypedScalar, TypedValue, ValueKind } from "./types.js";
import { OPERATORS } from "./types.js";

export interface FieldCapabilities {
  valueKind: ValueKind | null;
  filterable: boolean;
  sortable: boolean;
  selectable: boolean;
}

const TEXT_TYPES = new Set(["text", "email", "uid", "enumeration", "url"]);
const LONG_TEXT_TYPES = new Set(["richtext", "markdown"]);
const NUMBER_TYPES = new Set(["number", "integer", "decimal"]);
const OPAQUE_TYPES = new Set(["relation", "media", "component", "dynamiczone"]);

/** Capabilities of a registry field type (FR-012, FR-014, FR-020). */
export function fieldCapabilities(type: string): FieldCapabilities {
  if (TEXT_TYPES.has(type)) return { valueKind: "text", filterable: true, sortable: true, selectable: true };
  if (LONG_TEXT_TYPES.has(type)) return { valueKind: "text", filterable: true, sortable: false, selectable: true };
  if (NUMBER_TYPES.has(type)) return { valueKind: "number", filterable: true, sortable: true, selectable: true };
  if (type === "boolean") return { valueKind: "boolean", filterable: true, sortable: true, selectable: true };
  if (type === "date" || type === "datetime") return { valueKind: "datetime", filterable: true, sortable: true, selectable: true };
  if (type === "time") return { valueKind: "time", filterable: true, sortable: true, selectable: true };
  if (type === "json") return { valueKind: null, filterable: false, sortable: false, selectable: true };
  if (OPAQUE_TYPES.has(type)) return { valueKind: null, filterable: false, sortable: false, selectable: false };
  // Unknown registry type: forward-compatible, readable but not queryable.
  return { valueKind: null, filterable: false, sortable: false, selectable: true };
}

type Arity = "scalar" | "list" | "pair" | "flag";

interface OperatorSpec {
  arity: Arity;
  kinds: readonly ValueKind[];
}

const ALL: readonly ValueKind[] = ["number", "boolean", "datetime", "time", "text", "uuid"];
const ORDERED: readonly ValueKind[] = ["number", "datetime", "time", "text"];
const TEXT: readonly ValueKind[] = ["text"];

export const OPERATOR_SPECS: Record<Operator, OperatorSpec> = {
  $eq: { arity: "scalar", kinds: ALL },
  $ne: { arity: "scalar", kinds: ALL },
  $eqi: { arity: "scalar", kinds: TEXT },
  $nei: { arity: "scalar", kinds: TEXT },
  $lt: { arity: "scalar", kinds: ORDERED },
  $lte: { arity: "scalar", kinds: ORDERED },
  $gt: { arity: "scalar", kinds: ORDERED },
  $gte: { arity: "scalar", kinds: ORDERED },
  $between: { arity: "pair", kinds: ORDERED },
  $in: { arity: "list", kinds: ALL },
  $notIn: { arity: "list", kinds: ALL },
  $contains: { arity: "scalar", kinds: TEXT },
  $notContains: { arity: "scalar", kinds: TEXT },
  $containsi: { arity: "scalar", kinds: TEXT },
  $notContainsi: { arity: "scalar", kinds: TEXT },
  $startsWith: { arity: "scalar", kinds: TEXT },
  $startsWithi: { arity: "scalar", kinds: TEXT },
  $endsWith: { arity: "scalar", kinds: TEXT },
  $endsWithi: { arity: "scalar", kinds: TEXT },
  $null: { arity: "flag", kinds: ALL },
  $notNull: { arity: "flag", kinds: ALL },
};

export function isOperator(key: string): key is Operator {
  return (OPERATORS as readonly string[]).includes(key);
}

export function operatorAllowed(op: Operator, kind: ValueKind): boolean {
  return OPERATOR_SPECS[op].kinds.includes(kind);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?$/;
const NUMBER_RE = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

/** Booleans from the query string: true|false|1|0 (case-insensitive). */
export function parseFlag(raw: unknown): boolean | undefined {
  if (raw === true || raw === false) return raw;
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return undefined;
}

/** Coerce one raw scalar to the comparison kind; `{ error }` on mismatch. */
export function coerceScalar(raw: unknown, kind: ValueKind): { value: TypedScalar } | { error: string } {
  if (typeof raw === "number" || typeof raw === "boolean") raw = String(raw);
  if (typeof raw !== "string") return { error: "Expected a single value" };
  switch (kind) {
    case "text":
      return { value: raw };
    case "number": {
      const t = raw.trim();
      const n = Number(t);
      if (t === "" || !NUMBER_RE.test(t) || !Number.isFinite(n)) return { error: `Expected a number, got "${truncate(raw)}"` };
      return { value: n };
    }
    case "boolean": {
      const b = parseFlag(raw);
      if (b === undefined) return { error: `Expected true or false, got "${truncate(raw)}"` };
      return { value: b };
    }
    case "datetime": {
      const t = raw.trim();
      if (!DATE_RE.test(t) || Number.isNaN(Date.parse(t.replace(" ", "T")))) return { error: `Expected an ISO date or datetime, got "${truncate(raw)}"` };
      return { value: t };
    }
    case "time": {
      const t = raw.trim();
      if (!TIME_RE.test(t)) return { error: `Expected a time (HH:MM[:SS]), got "${truncate(raw)}"` };
      return { value: t };
    }
    case "uuid":
      if (!UUID_RE.test(raw.trim())) return { error: `Expected a UUID, got "${truncate(raw)}"` };
      return { value: raw.trim().toLowerCase() };
  }
}

/** qs yields arrays, or index-keyed objects past arrayLimit; normalize both. */
export function asList(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    const keys = Object.keys(raw);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      return keys.sort((a, b) => Number(a) - Number(b)).map((k) => (raw as Record<string, unknown>)[k]);
    }
  }
  return null;
}

/** Coerce an operator's raw value per its arity. */
export function coerceOperand(
  op: Operator,
  raw: unknown,
  kind: ValueKind,
  maxInValues: number,
): { value: TypedValue } | { error: string } {
  const spec = OPERATOR_SPECS[op];
  switch (spec.arity) {
    case "flag": {
      const b = parseFlag(raw);
      if (b === undefined) return { error: `${op} expects true or false` };
      return { value: b };
    }
    case "scalar":
      if (Array.isArray(raw) || (raw !== null && typeof raw === "object")) return { error: `${op} expects a single value` };
      return coerceScalar(raw, kind);
    case "list":
    case "pair": {
      const list = asList(raw);
      if (!list) return { error: spec.arity === "pair" ? `${op} expects exactly two values` : `${op} expects a list of values` };
      if (spec.arity === "pair" && list.length !== 2) return { error: `${op} expects exactly two values` };
      if (spec.arity === "list" && list.length > maxInValues) return { error: `${op} accepts at most ${maxInValues} values` };
      const out: TypedScalar[] = [];
      for (const item of list) {
        const c = coerceScalar(item, kind);
        if ("error" in c) return c;
        out.push(c.value);
      }
      return { value: out };
    }
  }
}

function truncate(s: string): string {
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}
