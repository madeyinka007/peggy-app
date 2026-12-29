/**
 * `filters` → FilterNode tree (FR-003..FR-012, research R-05).
 * Every key is resolved as a logical operator, a field operator, a content
 * field or a system field; anything else is a ValidationIssue with a path.
 */
import type { FieldRef, FilterNode, SchemaDescriptor, ValidationIssue, ValueKind } from "./types.js";
import { coerceOperand, fieldCapabilities, isOperator, operatorAllowed, asList } from "./operators.js";
import { SYSTEM_FIELDS, isSystemField } from "./system-fields.js";

const LOGICAL = new Set(["$and", "$or", "$not"]);

interface Ctx {
  schema: SchemaDescriptor;
  issues: ValidationIssue[];
  conditions: number;
  depthExceeded: boolean;
  countExceeded: boolean;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function resolveField(name: string, ctx: Ctx, path: string[]): { ref: FieldRef; kind: ValueKind; ops?: readonly string[] } | null {
  if (isSystemField(name)) {
    const spec = SYSTEM_FIELDS[name];
    if (!spec.filterable) {
      ctx.issues.push({ path, message: `Field "${name}" is not filterable` });
      return null;
    }
    return { ref: { source: "system", name, type: spec.valueKind }, kind: spec.valueKind, ...(spec.operators ? { ops: spec.operators } : {}) };
  }
  if (!Object.prototype.hasOwnProperty.call(ctx.schema.fields, name)) {
    ctx.issues.push({ path, message: `Invalid key "${name}": not a field of "${ctx.schema.slug}" or a supported operator` });
    return null;
  }
  const type = String(ctx.schema.fields[name]);
  const caps = fieldCapabilities(type);
  if (!caps.filterable || !caps.valueKind) {
    ctx.issues.push({ path, message: `Field "${name}" of type "${type}" is not filterable` });
    return null;
  }
  return { ref: { source: "content", name, type }, kind: caps.valueKind };
}

function combine(kind: "and" | "or", children: FilterNode[]): FilterNode | null {
  if (children.length === 0) return null;
  if (children.length === 1 && kind === "and") return children[0] ?? null;
  return { kind, children };
}

function checkDepth(depth: number, ctx: Ctx, path: string[]): boolean {
  if (depth > ctx.schema.limits.maxDepth) {
    if (!ctx.depthExceeded) ctx.issues.push({ path, message: `Filters nest deeper than ${ctx.schema.limits.maxDepth} logical levels` });
    ctx.depthExceeded = true;
    return false;
  }
  return true;
}

function countLeaf(ctx: Ctx, path: string[]): boolean {
  ctx.conditions += 1;
  if (ctx.conditions > ctx.schema.limits.maxConditions) {
    if (!ctx.countExceeded) ctx.issues.push({ path, message: `Filters contain more than ${ctx.schema.limits.maxConditions} conditions` });
    ctx.countExceeded = true;
    return false;
  }
  return true;
}

/** A filters object whose keys are fields or $and/$or/$not. */
function parseGroup(obj: unknown, ctx: Ctx, path: string[], depth: number): FilterNode | null {
  if (!isPlainObject(obj)) {
    ctx.issues.push({ path, message: "Expected an object of filters" });
    return null;
  }
  const children: FilterNode[] = [];
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    const p = [...path, key];
    if (LOGICAL.has(key)) {
      const node = parseLogical(key, value, ctx, p, depth + 1, (o, pp, d) => parseGroup(o, ctx, pp, d));
      if (node) children.push(node);
    } else if (key.startsWith("$")) {
      ctx.issues.push({ path: p, message: isOperator(key) ? `Operator "${key}" must be applied to a field` : `Unsupported operator "${key}"` });
    } else {
      const field = resolveField(key, ctx, p);
      if (!field) continue;
      const node = parseFieldValue(field, value, ctx, p, depth);
      if (node) children.push(node);
    }
  }
  return combine("and", children);
}

function parseLogical(
  key: string,
  value: unknown,
  ctx: Ctx,
  path: string[],
  depth: number,
  inner: (o: unknown, p: string[], d: number) => FilterNode | null,
): FilterNode | null {
  if (!checkDepth(depth, ctx, path)) return null;
  if (key === "$not") {
    const child = inner(value, path, depth);
    return child ? { kind: "not", child } : null;
  }
  const list = asList(value);
  if (!list) {
    ctx.issues.push({ path, message: `${key} expects a list of filter objects` });
    return null;
  }
  const children: FilterNode[] = [];
  list.forEach((item, i) => {
    const n = inner(item, [...path, String(i)], depth);
    if (n) children.push(n);
  });
  if (children.length === 0) return null;
  return { kind: key === "$and" ? "and" : "or", children };
}

/** Value under a field key: bare value ($eq), bare list ($in), or operator object. */
function parseFieldValue(
  field: { ref: FieldRef; kind: ValueKind; ops?: readonly string[] },
  value: unknown,
  ctx: Ctx,
  path: string[],
  depth: number,
): FilterNode | null {
  if (!isPlainObject(value) || asList(value)) {
    const op = Array.isArray(value) || asList(value) ? "$in" : "$eq";
    return leaf(field, op, value, ctx, path);
  }
  const children: FilterNode[] = [];
  for (const key of Object.keys(value)) {
    const p = [...path, key];
    const v = value[key];
    if (LOGICAL.has(key)) {
      const node = parseLogical(key, v, ctx, p, depth + 1, (o, pp, d) => parseFieldValue(field, o, ctx, pp, d));
      if (node) children.push(node);
    } else if (isOperator(key)) {
      const node = leaf(field, key, v, ctx, p);
      if (node) children.push(node);
    } else if (key.startsWith("$")) {
      ctx.issues.push({ path: p, message: `Unsupported operator "${key}"` });
    } else {
      ctx.issues.push({ path: p, message: `Nested filtering on "${field.ref.name}" is not supported` });
    }
  }
  return combine("and", children);
}

function leaf(
  field: { ref: FieldRef; kind: ValueKind; ops?: readonly string[] },
  op: string,
  raw: unknown,
  ctx: Ctx,
  path: string[],
): FilterNode | null {
  if (!isOperator(op)) return null;
  if (field.ops && !field.ops.includes(op)) {
    ctx.issues.push({ path, message: `Operator "${op}" is not supported on "${field.ref.name}"` });
    return null;
  }
  if (!operatorAllowed(op, field.kind)) {
    ctx.issues.push({ path, message: `Operator "${op}" is not supported on field "${field.ref.name}" (${field.ref.type})` });
    return null;
  }
  if (!countLeaf(ctx, path)) return null;
  const c = coerceOperand(op, raw, field.kind, ctx.schema.limits.maxInValues);
  if ("error" in c) {
    ctx.issues.push({ path, message: c.error });
    return null;
  }
  return { kind: "leaf", field: field.ref, valueKind: field.kind, op, value: c.value };
}

export function parseFilters(raw: unknown, schema: SchemaDescriptor, issues: ValidationIssue[]): FilterNode | null {
  if (raw === undefined) return null;
  const ctx: Ctx = { schema, issues, conditions: 0, depthExceeded: false, countExceeded: false };
  return parseGroup(raw, ctx, ["filters"], 0);
}
